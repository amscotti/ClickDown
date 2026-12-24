import { db } from '../config/database';
import type { AuthUser } from '../middleware/auth';
import { TASK_PRIORITIES, type TaskPriority } from '../models/task.model';
import { realtime } from '../realtime/realtime';
import { activityService } from '../services/activity.service';
import { attachmentService } from '../services/attachment.service';
import { boardService } from '../services/board.service';
import { commentService } from '../services/comment.service';
import { labelService } from '../services/label.service';
import { getLinkHost, linkService } from '../services/link.service';
import { taskService } from '../services/task.service';
import { teamService } from '../services/team.service';
import { AppError, PermissionError, ValidationError } from '../utils/errors';

// ─── Types ───────────────────────────────────────────────────────────────────

interface JsonSchema {
  type: string;
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: JsonSchema;
}

export interface McpToolResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function ok(data: unknown): McpToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function toolError(error: unknown): McpToolResult {
  const message = error instanceof AppError ? error.message : 'Internal error';
  return { content: [{ type: 'text', text: `Error: ${message}` }], isError: true };
}

function str(args: Record<string, unknown>, key: string): string | undefined {
  const v = args[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

function bool(args: Record<string, unknown>, key: string): boolean | undefined {
  const v = args[key];
  return typeof v === 'boolean' ? v : undefined;
}

/** Resolve a team by slug and assert the user is a member. */
function requireTeamAccess(teamSlug: string, user: AuthUser) {
  const team = teamService.getBySlug(teamSlug);
  if (!teamService.isTeamMember(team.id, user.id)) {
    throw new PermissionError(`You are not a member of team "${teamSlug}"`);
  }
  return team;
}

/** Resolve team + board by slugs and assert membership. */
function requireBoardAccess(teamSlug: string, boardSlug: string, user: AuthUser) {
  const team = requireTeamAccess(teamSlug, user);
  const board = boardService.getBySlug(team.id, boardSlug);
  return { team, board };
}

/** Resolve team + board by slugs and assert edit access (not a viewer). */
function requireBoardEditAccess(teamSlug: string, boardSlug: string, user: AuthUser) {
  const ctx = requireBoardAccess(teamSlug, boardSlug, user);
  if (!teamService.canEditTasks(ctx.team.id, user.id)) {
    throw new PermissionError('Viewers have read-only access to this team');
  }
  return ctx;
}

/** Resolve a task by ID and assert the user is a member of its team. */
function requireTaskAccess(taskId: string, user: AuthUser) {
  const task = taskService.getByIdWithDetails(taskId);
  if (!task.columnTeamId || !teamService.isTeamMember(task.columnTeamId, user.id)) {
    throw new PermissionError('You do not have access to this task');
  }
  return task;
}

/** Resolve a task by ID and assert edit access (not a viewer). */
function requireTaskEditAccess(taskId: string, user: AuthUser) {
  const task = requireTaskAccess(taskId, user);
  if (!task.columnTeamId || !teamService.canEditTasks(task.columnTeamId, user.id)) {
    throw new PermissionError('Viewers have read-only access to this team');
  }
  return task;
}

function broadcastForTask(task: { columnBoardId?: string }): void {
  // Omit triggeredBy so the token/OAuth owner's open browser tab refreshes live
  // when their AI agent mutates a board.
  if (task.columnBoardId) realtime.broadcastRefresh(task.columnBoardId);
}

function parsePriority(raw: unknown): TaskPriority | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !TASK_PRIORITIES.includes(raw as TaskPriority)) {
    throw new ValidationError(`Invalid priority. Must be one of: ${TASK_PRIORITIES.join(', ')}`);
  }
  return raw as TaskPriority;
}

function parseDueDate(raw: unknown): Date | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (typeof raw !== 'string') throw new ValidationError('dueDate must be an ISO date string');
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) throw new ValidationError('Invalid dueDate');
  return d;
}

// ─── Tool definitions (MCP schema) ───────────────────────────────────────────

export const MCP_TOOLS: McpToolDef[] = [
  {
    name: 'list_teams',
    description:
      'List all teams the authenticated user belongs to. Returns team slugs needed by list_boards.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_team_members',
    description:
      'List members of a team with user IDs, display names, and roles (for assigning tasks).',
    inputSchema: {
      type: 'object',
      properties: {
        teamSlug: { type: 'string', description: 'Team slug (from list_teams)' },
      },
      required: ['teamSlug'],
    },
  },
  {
    name: 'list_boards',
    description: 'List boards in a team, including their columns and column IDs.',
    inputSchema: {
      type: 'object',
      properties: {
        teamSlug: { type: 'string', description: 'Team slug (from list_teams)' },
      },
      required: ['teamSlug'],
    },
  },
  {
    name: 'get_board',
    description: 'Get a board with its columns (names, IDs, positions, WIP limits).',
    inputSchema: {
      type: 'object',
      properties: {
        teamSlug: { type: 'string', description: 'Team slug' },
        boardSlug: { type: 'string', description: 'Board slug' },
      },
      required: ['teamSlug', 'boardSlug'],
    },
  },
  {
    name: 'list_tasks',
    description:
      'List tasks on a board with IDs, titles, column, priority, assignee, due date, and archived state. Filter by column, assignee, or archived state.',
    inputSchema: {
      type: 'object',
      properties: {
        teamSlug: { type: 'string', description: 'Team slug' },
        boardSlug: { type: 'string', description: 'Board slug' },
        columnId: { type: 'string', description: 'Only tasks in this column ID' },
        assignedToMe: { type: 'boolean', description: 'Only tasks assigned to the token user' },
        includeArchived: { type: 'boolean', description: 'Include archived tasks' },
      },
      required: ['teamSlug', 'boardSlug'],
    },
  },
  {
    name: 'get_task',
    description:
      'Get full task details: description, column/board/team context, assignee, priority, due date, checklist (with item IDs and completion), comments, labels, and attachments.',
    inputSchema: {
      type: 'object',
      properties: { taskId: { type: 'string', description: 'Task ID' } },
      required: ['taskId'],
    },
  },
  {
    name: 'create_task',
    description:
      'Create a task on a board. Defaults to the first column if columnId is omitted. Returns the new task with its ID.',
    inputSchema: {
      type: 'object',
      properties: {
        teamSlug: { type: 'string', description: 'Team slug' },
        boardSlug: { type: 'string', description: 'Board slug' },
        title: { type: 'string', description: 'Task title' },
        columnId: { type: 'string', description: 'Column ID (defaults to first column)' },
        description: { type: 'string', description: 'Markdown description' },
        priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
        dueDate: { type: 'string', description: 'ISO date, e.g. 2026-08-01' },
        assignToMe: { type: 'boolean', description: 'Assign the task to the token user' },
      },
      required: ['teamSlug', 'boardSlug', 'title'],
    },
  },
  {
    name: 'update_task',
    description:
      'Update task fields. Only provided fields are changed. Pass assigneeId="" or dueDate="" to clear them.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Task ID' },
        title: { type: 'string' },
        description: { type: 'string', description: 'Markdown description' },
        priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
        assigneeId: { type: 'string', description: 'User ID, or empty string to unassign' },
        dueDate: { type: 'string', description: 'ISO date, or empty string to clear' },
      },
      required: ['taskId'],
    },
  },
  {
    name: 'move_task',
    description:
      'Move a task to another column (or position within a column). Use this to mark work as started/done.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Task ID' },
        columnId: { type: 'string', description: 'Target column ID' },
        position: { type: 'number', description: 'Position in the column (default: end)' },
      },
      required: ['taskId', 'columnId'],
    },
  },
  {
    name: 'archive_task',
    description: 'Archive (soft-hide) or unarchive a task.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Task ID' },
        archived: { type: 'boolean', description: 'true to archive, false to restore' },
      },
      required: ['taskId', 'archived'],
    },
  },
  {
    name: 'delete_task',
    description: 'Permanently delete a task and its comments, checklist, and attachments.',
    inputSchema: {
      type: 'object',
      properties: { taskId: { type: 'string', description: 'Task ID' } },
      required: ['taskId'],
    },
  },
  {
    name: 'add_comment',
    description:
      'Add a comment to a task. Use this to leave progress notes or context for teammates.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Task ID' },
        body: { type: 'string', description: 'Comment text (max 2000 chars)' },
      },
      required: ['taskId', 'body'],
    },
  },
  {
    name: 'add_checklist_item',
    description: 'Add a checklist item to a task. Returns the item with its ID.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Task ID' },
        text: { type: 'string', description: 'Checklist item text' },
      },
      required: ['taskId', 'text'],
    },
  },
  {
    name: 'toggle_checklist_item',
    description: 'Toggle a checklist item between complete and incomplete.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Task ID' },
        itemId: { type: 'string', description: 'Checklist item ID (from get_task)' },
      },
      required: ['taskId', 'itemId'],
    },
  },
  {
    name: 'delete_checklist_item',
    description: 'Delete a checklist item from a task.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Task ID' },
        itemId: { type: 'string', description: 'Checklist item ID' },
      },
      required: ['taskId', 'itemId'],
    },
  },
  {
    name: 'add_task_link',
    description:
      'Attach a validated http/https URL (PR, design doc, Figma, etc.) to a task for easy reference.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Task ID' },
        url: { type: 'string', description: 'Full http:// or https:// URL (max 2048 chars)' },
        title: { type: 'string', description: 'Optional display label (max 120 chars)' },
      },
      required: ['taskId', 'url'],
    },
  },
  {
    name: 'remove_task_link',
    description: 'Remove an external link from a task.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Task ID' },
        linkId: { type: 'string', description: 'Link ID (from get_task)' },
      },
      required: ['taskId', 'linkId'],
    },
  },
  {
    name: 'search_tasks',
    description:
      'Search task titles and descriptions across all boards the user can access. Returns matching tasks with board/team context.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search text (case-insensitive substring)' },
        teamSlug: { type: 'string', description: 'Limit search to one team' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_my_tasks',
    description:
      'Get all open (non-archived) tasks assigned to the token user, across every team and board, with column/board/team context.',
    inputSchema: { type: 'object', properties: {} },
  },
];

// ─── Tool implementations ────────────────────────────────────────────────────

async function callTool(
  name: string,
  args: Record<string, unknown>,
  user: AuthUser
): Promise<McpToolResult> {
  switch (name) {
    case 'list_teams': {
      const teams = teamService.getTeamsForUser(user.id);
      return ok({
        teams: teams.map((t) => ({
          slug: t.slug,
          name: t.name,
          description: t.description,
          memberCount: t.memberCount,
        })),
      });
    }

    case 'list_team_members': {
      const team = requireTeamAccess(str(args, 'teamSlug') ?? '', user);
      const members = teamService.getTeamMembers(team.id);
      return ok({
        team: { slug: team.slug, name: team.name },
        members: members.map((m) => ({
          id: m.user.id,
          name: m.user.displayName,
          email: m.user.email,
          role: m.role,
        })),
      });
    }

    case 'list_boards': {
      const team = requireTeamAccess(str(args, 'teamSlug') ?? '', user);
      const boards = boardService.getBoardsForTeam(team.id);
      return ok({
        team: { slug: team.slug, name: team.name },
        boards: boards.map((b) => ({
          slug: b.slug,
          name: b.name,
          description: b.description,
          columns: boardService.getColumnsForBoard(b.id).map((c) => ({
            id: c.id,
            name: c.name,
            position: c.position,
            wipLimit: c.wipLimit,
          })),
        })),
      });
    }

    case 'get_board': {
      const { team, board } = requireBoardAccess(
        str(args, 'teamSlug') ?? '',
        str(args, 'boardSlug') ?? '',
        user
      );
      const withColumns = boardService.getBoardWithColumns(board.id);
      return ok({
        team: { slug: team.slug, name: team.name },
        board: {
          id: withColumns.id,
          slug: withColumns.slug,
          name: withColumns.name,
          description: withColumns.description,
          columns: withColumns.columns.map((c) => ({
            id: c.id,
            name: c.name,
            position: c.position,
            wipLimit: c.wipLimit,
            color: c.color,
          })),
        },
      });
    }

    case 'list_tasks': {
      const { team, board } = requireBoardAccess(
        str(args, 'teamSlug') ?? '',
        str(args, 'boardSlug') ?? '',
        user
      );
      const includeArchived = bool(args, 'includeArchived') ?? false;
      const columnId = str(args, 'columnId');
      const assignedToMe = bool(args, 'assignedToMe') ?? false;

      let tasks = columnId
        ? taskService.getTasksForColumn(columnId, includeArchived)
        : taskService.getTasksForBoard(board.id);
      if (!includeArchived) tasks = tasks.filter((t) => !t.archived);
      if (assignedToMe) tasks = tasks.filter((t) => t.assigneeId === user.id);
      // Scope to this board even when filtering by column (columns are board-scoped,
      // but be defensive — a columnId from another board must not leak tasks).
      tasks = tasks.filter((t) => t.columnBoardId === board.id);

      const columns = new Map(boardService.getColumnsForBoard(board.id).map((c) => [c.id, c.name]));
      return ok({
        team: { slug: team.slug, name: team.name },
        board: { slug: board.slug, name: board.name },
        count: tasks.length,
        tasks: tasks.map((t) => ({
          id: t.id,
          title: t.title,
          description: t.description,
          column: { id: t.columnId, name: columns.get(t.columnId) ?? null },
          position: t.position,
          priority: t.priority,
          assignee: t.assigneeId ? { id: t.assigneeId, name: t.assigneeName } : null,
          dueDate: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : null,
          archived: !!t.archived,
          updatedAt: t.updatedAt.toISOString(),
        })),
      });
    }

    case 'get_task': {
      const task = requireTaskAccess(str(args, 'taskId') ?? '', user);
      const checklist = taskService.getChecklist(task.id);
      const comments = commentService.listForTask(task.id);
      const labels = labelService.listForTask(task.id);
      const attachments = attachmentService.listForTask(task.id);
      const links = linkService.listForTask(task.id);
      const column = boardService.getColumnById(task.columnId);
      // getByIdWithDetails only carries board/team IDs — resolve display data.
      const board = boardService.getById(column.boardId);
      const team = teamService.getById(board.teamId);
      return ok({
        task: {
          id: task.id,
          title: task.title,
          description: task.description,
          priority: task.priority,
          archived: !!task.archived,
          dueDate: task.dueDate ? task.dueDate.toISOString().slice(0, 10) : null,
          position: task.position,
          column: { id: task.columnId, name: column.name },
          board: { id: board.id, slug: board.slug, name: board.name },
          team: { id: team.id, slug: team.slug, name: team.name },
          assignee: task.assigneeId ? { id: task.assigneeId, name: task.assigneeName } : null,
          createdBy: { id: task.createdBy, name: task.creatorName },
          createdAt: task.createdAt.toISOString(),
          updatedAt: task.updatedAt.toISOString(),
          url: `/tasks/${task.id}`,
        },
        checklist: {
          total: checklist.length,
          completed: checklist.filter((i) => i.completed).length,
          items: checklist.map((i) => ({ id: i.id, text: i.text, completed: i.completed })),
        },
        labels: labels.map((l) => ({ id: l.id, name: l.name, color: l.color })),
        comments: comments.map((c) => ({
          id: c.id,
          author: { id: c.userId, name: c.userName },
          body: c.body,
          createdAt: c.createdAt.toISOString(),
        })),
        attachments: attachments.map((a) => ({
          id: a.id,
          filename: a.filename,
          sizeBytes: a.sizeBytes,
          url: `/attachments/${a.id}/download`,
        })),
        links: links.map((l) => ({
          id: l.id,
          url: l.url,
          title: l.title,
          createdAt: l.createdAt.toISOString(),
        })),
      });
    }

    case 'create_task': {
      const { board } = requireBoardEditAccess(
        str(args, 'teamSlug') ?? '',
        str(args, 'boardSlug') ?? '',
        user
      );
      const title = str(args, 'title');
      if (!title || title.length < 2 || title.length > 200) {
        throw new ValidationError('title is required (2–200 characters)');
      }

      const description = args.description === undefined ? undefined : String(args.description);
      if (description !== undefined && description.length > 5000) {
        throw new ValidationError('description must be 5000 characters or fewer');
      }
      const priority = parsePriority(args.priority);
      const dueDate = parseDueDate(args.dueDate);

      let columnId = str(args, 'columnId');
      if (!columnId) {
        const columns = boardService.getColumnsForBoard(board.id);
        const first = columns.sort((a, b) => a.position - b.position)[0];
        if (!first) throw new ValidationError('Board has no columns');
        columnId = first.id;
      } else {
        const targetCol = boardService.getColumnById(columnId);
        if (targetCol.boardId !== board.id) {
          throw new PermissionError('Column does not belong to this board');
        }
      }
      const assignToMe = bool(args, 'assignToMe') ?? false;

      const task = await taskService.createTask({
        columnId,
        title,
        description,
        priority,
        dueDate,
        assigneeId: assignToMe ? user.id : undefined,
        createdBy: user.id,
      });
      activityService.record(task.id, 'created this task (via MCP)', user.id);
      realtime.broadcastRefresh(board.id);
      return ok({ created: true, task: { id: task.id, title: task.title, columnId } });
    }

    case 'update_task': {
      const task = requireTaskEditAccess(str(args, 'taskId') ?? '', user);
      const updates: Record<string, unknown> = {};
      if (args.title !== undefined) {
        const title = str(args, 'title');
        if (!title || title.length < 2 || title.length > 200) {
          throw new ValidationError('title must be 2–200 characters');
        }
        updates.title = title;
      }
      if (args.description !== undefined) {
        if (args.description !== null && typeof args.description !== 'string') {
          throw new ValidationError('description must be a string or null');
        }
        if (typeof args.description === 'string' && args.description.length > 5000) {
          throw new ValidationError('description must be 5000 characters or fewer');
        }
        updates.description = args.description === '' ? null : args.description;
      }
      if (args.priority !== undefined) {
        updates.priority = parsePriority(args.priority);
      }
      if (args.assigneeId !== undefined) {
        if (args.assigneeId === '' || args.assigneeId === null) {
          updates.assigneeId = null;
        } else {
          const assigneeId = str(args, 'assigneeId');
          if (!assigneeId) throw new ValidationError('assigneeId must be a string');
          if (!task.columnTeamId || !teamService.isTeamMember(task.columnTeamId, assigneeId)) {
            throw new PermissionError('Assignee must be a member of this team');
          }
          updates.assigneeId = assigneeId;
        }
      }
      if (args.dueDate !== undefined) {
        if (args.dueDate === '' || args.dueDate === null) {
          updates.dueDate = null;
        } else {
          updates.dueDate = parseDueDate(args.dueDate);
        }
      }
      if (Object.keys(updates).length === 0) {
        throw new ValidationError('No fields to update');
      }
      const updated = await taskService.updateTask(
        task.id,
        updates as Parameters<typeof taskService.updateTask>[1]
      );
      activityService.record(task.id, 'updated this task (via MCP)', user.id);
      broadcastForTask(task);
      return ok({ updated: true, task: { id: updated.id, title: updated.title } });
    }

    case 'move_task': {
      const task = requireTaskEditAccess(str(args, 'taskId') ?? '', user);
      const columnId = str(args, 'columnId') ?? '';
      if (!columnId) throw new ValidationError('columnId is required');
      const column = boardService.getColumnById(columnId);
      if (column.boardId !== task.columnBoardId) {
        throw new PermissionError('Target column does not belong to this board');
      }
      let position: number;
      if (args.position !== undefined) {
        if (
          typeof args.position !== 'number' ||
          !Number.isInteger(args.position) ||
          args.position < 0
        ) {
          throw new ValidationError('position must be a non-negative integer');
        }
        position = args.position;
      } else {
        position = taskService.getTasksForColumn(columnId, true).length;
      }
      const moved = await taskService.moveTask(task.id, { columnId, position });
      activityService.record(task.id, `moved to column "${column.name}" (via MCP)`, user.id);
      broadcastForTask(task);
      return ok({
        moved: true,
        task: { id: moved.id, columnId, position, columnName: column.name },
      });
    }

    case 'archive_task': {
      const task = requireTaskEditAccess(str(args, 'taskId') ?? '', user);
      const archived = bool(args, 'archived') ?? true;
      if (archived) {
        taskService.archiveTask(task.id);
        activityService.record(task.id, 'archived this task (via MCP)', user.id);
      } else {
        taskService.unarchiveTask(task.id);
        activityService.record(task.id, 'unarchived this task (via MCP)', user.id);
      }
      broadcastForTask(task);
      return ok({ taskId: task.id, archived });
    }

    case 'delete_task': {
      const task = requireTaskEditAccess(str(args, 'taskId') ?? '', user);
      if (
        !task.columnTeamId ||
        (!teamService.isTeamAdmin(task.columnTeamId, user.id) && task.createdBy !== user.id)
      ) {
        throw new PermissionError('Only the task creator or a team admin can delete this task');
      }
      taskService.deleteTask(task.id);
      // No activity record: the task (and its activity FK target) is gone.
      broadcastForTask(task);
      return ok({ deleted: true, taskId: task.id });
    }

    case 'add_comment': {
      const task = requireTaskEditAccess(str(args, 'taskId') ?? '', user);
      const body = str(args, 'body');
      if (!body || body.length > 2000) {
        throw new ValidationError('Comment body required (max 2000 chars)');
      }
      const comment = commentService.add(task.id, user.id, body);
      activityService.record(task.id, 'commented (via MCP)', user.id);
      broadcastForTask(task);
      return ok({
        comment: {
          id: comment.id,
          taskId: task.id,
          body: comment.body,
          createdAt: comment.createdAt.toISOString(),
        },
      });
    }

    case 'add_checklist_item': {
      const task = requireTaskEditAccess(str(args, 'taskId') ?? '', user);
      const text = str(args, 'text');
      if (!text || text.length > 500) {
        throw new ValidationError('Checklist item text required (max 500 chars)');
      }
      const item = taskService.addChecklistItem(task.id, text);
      activityService.record(task.id, 'added checklist item (via MCP)', user.id);
      broadcastForTask(task);
      return ok({ added: true, item: { id: item.id, text: item.text, completed: false } });
    }

    case 'toggle_checklist_item': {
      const task = requireTaskEditAccess(str(args, 'taskId') ?? '', user);
      const itemId = str(args, 'itemId') ?? '';
      taskService.toggleChecklistItem(task.id, itemId);
      activityService.record(task.id, 'toggled checklist item (via MCP)', user.id);
      broadcastForTask(task);
      const items = taskService.getChecklist(task.id);
      const item = items.find((i) => i.id === itemId);
      return ok({
        toggled: true,
        item: item ? { id: item.id, text: item.text, completed: item.completed } : null,
      });
    }

    case 'delete_checklist_item': {
      const task = requireTaskEditAccess(str(args, 'taskId') ?? '', user);
      const itemId = str(args, 'itemId') ?? '';
      taskService.deleteChecklistItem(task.id, itemId);
      activityService.record(task.id, 'deleted checklist item (via MCP)', user.id);
      broadcastForTask(task);
      return ok({ deleted: true, itemId });
    }

    case 'add_task_link': {
      const task = requireTaskEditAccess(str(args, 'taskId') ?? '', user);
      const url = str(args, 'url') ?? '';
      const title = args.title === undefined ? undefined : String(args.title);
      const link = linkService.add(task.id, user.id, url, title);
      activityService.record(
        task.id,
        'added a link (via MCP)',
        user.id,
        link.title || getLinkHost(link.url)
      );
      broadcastForTask(task);
      return ok({
        added: true,
        link: {
          id: link.id,
          url: link.url,
          title: link.title,
          createdAt: link.createdAt.toISOString(),
        },
      });
    }

    case 'remove_task_link': {
      const task = requireTaskEditAccess(str(args, 'taskId') ?? '', user);
      const linkId = str(args, 'linkId') ?? '';
      if (!linkId) throw new ValidationError('linkId is required');
      const link = linkService.getById(linkId);
      if (!link || link.taskId !== task.id) {
        throw new ValidationError('Link not found on this task');
      }
      if (
        !task.columnTeamId ||
        (!teamService.isTeamAdmin(task.columnTeamId, user.id) && link.createdBy !== user.id)
      ) {
        throw new PermissionError('Only the link creator or a team admin can remove this link');
      }
      linkService.delete(link.id);
      activityService.record(
        task.id,
        'removed a link (via MCP)',
        user.id,
        link.title || getLinkHost(link.url)
      );
      broadcastForTask(task);
      return ok({ removed: true, linkId: link.id });
    }

    case 'search_tasks': {
      const query = (str(args, 'query') ?? '').toLowerCase();
      if (!query) throw new ValidationError('query is required');
      const teamFilter = str(args, 'teamSlug');
      const like = `%${query}%`;

      const rows = db
        .prepare(
          `SELECT t.id, t.title, t.description, t.priority, t.due_date,
                  t.assignee_id, u.display_name as assignee_name,
                  b.slug as board_slug, b.name as board_name,
                  tm_info.slug as team_slug, tm_info.name as team_name
           FROM tasks t
           JOIN columns c ON c.id = t.column_id
           JOIN boards b ON b.id = c.board_id
           JOIN teams tm_info ON tm_info.id = b.team_id
           JOIN team_members mem ON mem.team_id = b.team_id AND mem.user_id = ?
           LEFT JOIN users u ON u.id = t.assignee_id
           WHERE t.archived = 0
             AND (LOWER(t.title) LIKE ? OR LOWER(COALESCE(t.description, '')) LIKE ?)
             ${teamFilter ? 'AND tm_info.slug = ?' : ''}
           ORDER BY t.updated_at DESC
           LIMIT 100`
        )
        .all(...(teamFilter ? [user.id, like, like, teamFilter] : [user.id, like, like])) as Array<{
        id: string;
        title: string;
        description: string | null;
        priority: string;
        due_date: string | null;
        assignee_id: string | null;
        assignee_name: string | null;
        board_slug: string;
        board_name: string;
        team_slug: string;
        team_name: string;
      }>;

      const matches = rows.map((t) => ({
        id: t.id,
        title: t.title,
        description: t.description,
        priority: t.priority,
        dueDate: t.due_date ? t.due_date.slice(0, 10) : null,
        assignee: t.assignee_id ? { id: t.assignee_id, name: t.assignee_name } : null,
        board: { slug: t.board_slug, name: t.board_name },
        team: { slug: t.team_slug, name: t.team_name },
      }));
      return ok({ query, count: matches.length, tasks: matches });
    }

    case 'get_my_tasks': {
      const tasks = taskService.getTasksAssignedToUser(user.id).filter((t) => !t.archived);
      return ok({
        count: tasks.length,
        tasks: tasks.map((t) => ({
          id: t.id,
          title: t.title,
          description: t.description,
          priority: t.priority,
          dueDate: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : null,
          column: { id: t.columnId, name: t.columnName },
          board: { slug: t.boardSlug, name: t.boardName },
          team: { slug: t.teamSlug, name: t.teamName },
          updatedAt: t.updatedAt.toISOString(),
        })),
      });
    }

    default:
      throw new ValidationError(`Unknown tool: ${name}`);
  }
}

/** Dispatch a tools/call request. Tool errors are returned as results (MCP
 * convention); protocol-level errors are thrown to the JSON-RPC layer. */
export async function dispatchTool(
  name: string,
  args: Record<string, unknown> | undefined,
  user: AuthUser
): Promise<McpToolResult> {
  try {
    return await callTool(name, args ?? {}, user);
  } catch (error) {
    if (error instanceof AppError || error instanceof Error) return toolError(error);
    return toolError(new Error('Internal error'));
  }
}
