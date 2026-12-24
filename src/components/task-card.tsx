import type { PropsWithChildren } from '@kitajs/html';
import { formatDateOnly, isDateOverdue, toDateOnly } from '../utils/date';
import { contrastTextColor } from '../utils/html';
import { stripMarkdown } from '../utils/markdown';

interface TaskAssignee {
  displayName: string;
  avatarSeed: string;
}

export interface TaskCardLabel {
  id: string;
  name: string;
  color: string;
}

export interface TaskCardTask {
  id: string;
  title: string;
  description: string | null;
  priority: string;
  dueDate: string | Date | null;
  assignee: TaskAssignee | null;
  labels?: TaskCardLabel[];
  checklistTotal?: number;
  checklistDone?: number;
  commentCount?: number;
  attachmentCount?: number;
  linkCount?: number;
}

interface TaskCardProps {
  task: TaskCardTask;
  canEdit?: boolean;
  canSelect?: boolean;
}

function formatDate(date: Date | string) {
  return {
    display: formatDateOnly(date, { month: 'short', day: 'numeric' }),
    isOverdue: isDateOverdue(date),
  };
}

export function TaskCard({
  task,
  canEdit = true,
  canSelect = true,
}: PropsWithChildren<TaskCardProps>) {
  const dueDateInfo = task.dueDate ? formatDate(task.dueDate) : null;
  const plainDesc = stripMarkdown(task.description);
  const labels = task.labels ?? [];
  const checklistTotal = task.checklistTotal ?? 0;
  const checklistDone = task.checklistDone ?? 0;
  const commentCount = task.commentCount ?? 0;
  const attachmentCount = task.attachmentCount ?? 0;
  const linkCount = task.linkCount ?? 0;
  const hasMeta = checklistTotal > 0 || commentCount > 0 || attachmentCount > 0 || linkCount > 0;

  const ariaParts = [task.title, `${task.priority} priority`];
  if (task.assignee) ariaParts.push(`assigned to ${task.assignee.displayName}`);
  if (dueDateInfo) {
    ariaParts.push(
      dueDateInfo.isOverdue ? `overdue ${dueDateInfo.display}` : `due ${dueDateInfo.display}`
    );
  }

  return (
    <>
      {/* biome-ignore lint/a11y/useFocusableInteractive: task card needs div for draggable clickable card */}
      {/* biome-ignore lint/a11y/useSemanticElements: task card needs div for draggable clickable card */}
      <div
        id={`task-${task.id}`}
        class="task-card"
        data-task-id={task.id}
        data-priority={task.priority}
        draggable={canEdit ? 'true' : 'false'}
        tabindex="0"
        role="button"
        aria-label={ariaParts.join(', ')}
      >
        {canEdit && canSelect && (
          <input
            type="checkbox"
            class="bulk-select-cb"
            data-bulk-id={task.id}
            aria-label={`Select "${task.title}" for bulk actions`}
          />
        )}
        <div class="task-card-content">
          <header class="task-card-header">
            <span class={`priority-badge ${task.priority}`} title={`${task.priority} priority`}>
              <span class="priority-dot"></span>
              <span safe>{task.priority}</span>
            </span>
            <h4 safe>{task.title}</h4>
          </header>

          {plainDesc ? (
            <p safe class="task-description">
              {plainDesc.length > 100 ? `${plainDesc.substring(0, 100)}…` : plainDesc}
            </p>
          ) : null}

          {labels.length > 0 ? (
            <div class="task-card-labels">
              {labels.slice(0, 4).map((l) => (
                <span
                  safe
                  class="task-card-label"
                  style={`background: ${l.color}; color: ${contrastTextColor(l.color)};`}
                >
                  {l.name}
                </span>
              ))}
              {labels.length > 4 ? (
                <span class="task-card-label-more">+{labels.length - 4}</span>
              ) : null}
            </div>
          ) : null}

          <footer class="task-card-footer">
            <div class="task-card-footer-left">
              {task.assignee ? (
                <div class="task-assignee" title={task.assignee.displayName}>
                  <img
                    src={`/api/avatar/${task.assignee.avatarSeed}?name=${encodeURIComponent(task.assignee.displayName)}`}
                    alt={task.assignee.displayName}
                    class="avatar-small"
                  />
                </div>
              ) : (
                <div class="task-assignee unassigned" title="Unassigned">
                  <div class="avatar-placeholder-small" aria-hidden="true">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                      <circle cx="12" cy="7" r="4"></circle>
                    </svg>
                  </div>
                </div>
              )}

              {hasMeta ? (
                <div class="task-card-meta">
                  {checklistTotal > 0 ? (
                    <span
                      class={`task-meta-chip${checklistDone === checklistTotal ? ' done' : ''}`}
                      title={`Checklist: ${checklistDone} of ${checklistTotal} complete`}
                    >
                      <svg
                        aria-hidden="true"
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      >
                        <polyline points="9 11 12 14 22 4"></polyline>
                        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path>
                      </svg>
                      <span>
                        {checklistDone}/{checklistTotal}
                      </span>
                    </span>
                  ) : null}
                  {commentCount > 0 ? (
                    <span
                      class="task-meta-chip"
                      title={`${commentCount} ${commentCount === 1 ? 'comment' : 'comments'}`}
                    >
                      <svg
                        aria-hidden="true"
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      >
                        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
                      </svg>
                      <span>{commentCount}</span>
                    </span>
                  ) : null}
                  {attachmentCount > 0 ? (
                    <span
                      class="task-meta-chip"
                      title={`${attachmentCount} ${attachmentCount === 1 ? 'attachment' : 'attachments'}`}
                    >
                      <svg
                        aria-hidden="true"
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      >
                        <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"></path>
                      </svg>
                      <span>{attachmentCount}</span>
                    </span>
                  ) : null}
                  {linkCount > 0 ? (
                    <span
                      class="task-meta-chip"
                      title={`${linkCount} ${linkCount === 1 ? 'link' : 'links'}`}
                    >
                      <svg
                        aria-hidden="true"
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      >
                        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
                        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
                      </svg>
                      <span>{linkCount}</span>
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>

            {dueDateInfo ? (
              <time
                class={`task-due-date ${dueDateInfo.isOverdue ? 'overdue' : ''}`}
                datetime={task.dueDate ? toDateOnly(task.dueDate) : undefined}
                title={dueDateInfo.isOverdue ? 'Overdue' : 'Due date'}
              >
                {dueDateInfo.isOverdue ? '! ' : ''}
                {dueDateInfo.display}
              </time>
            ) : null}
          </footer>
        </div>

        {canEdit && (
          <div class="task-card-drag-handle" title="Drag to move" aria-hidden="true">
            ⋮⋮
          </div>
        )}
      </div>
    </>
  );
}
