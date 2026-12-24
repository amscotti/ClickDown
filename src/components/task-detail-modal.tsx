import type { PropsWithChildren } from '@kitajs/html';
import type { TaskPriority } from '../models/task.model';
import { formatDateOnly, isDateOverdue, toDateOnly } from '../utils/date';
import { alpine } from '../utils/html';
import { ChecklistSection } from './checklist';
import {
  TaskAttachmentItem,
  TaskCommentItem,
  TaskLabelsList,
  TaskLinkItem,
} from './fragments/task-extras';
import { Modal } from './modal';
import { PriorityField } from './priority-field';

interface TaskDetailMember {
  user: { id: string; displayName: string };
}

interface TaskDetailActivity {
  userName: string;
  event: string;
  detail: string | null;
  createdAt: Date;
}

interface TaskDetailColumn {
  id: string;
  name: string;
}

interface TaskDetailProps {
  task: {
    id: string;
    columnId?: string;
    title: string;
    description: string | null;
    priority: string;
    assigneeId: string | null;
    assigneeName: string | null;
    assigneeAvatarSeed: string | null;
    dueDate: Date | null;
    archived: boolean;
    creatorName: string;
    createdAt: Date;
  };
  columns?: TaskDetailColumn[];
  members: TaskDetailMember[];
  teamSlug: string;
  boardSlug: string;
  descriptionHtml: string;
  checklist: Array<{ id: string; text: string; completed: boolean }>;
  activity: TaskDetailActivity[];
  comments?: Array<{ id: string; userId: string; userName: string; body: string; createdAt: Date }>;
  labels?: Array<{ id: string; name: string; color: string }>;
  teamLabels?: Array<{ id: string; name: string; color: string }>;
  attachments?: Array<{ id: string; userId?: string | null; filename: string; sizeBytes: number }>;
  links?: Array<{ id: string; createdBy?: string | null; url: string; title: string | null }>;
  /** Current viewer, for comment/link/attachment moderation controls. */
  currentUserId?: string;
  canModerate?: boolean;
  canEdit?: boolean;
  canDeleteTask?: boolean;
}

function formatDate(date: Date | string | null): string {
  return date ? toDateOnly(date) : '';
}

function formatDateDisplay(date: Date | string | null): string {
  if (!date) return '';
  return formatDateOnly(date, { month: 'short', day: 'numeric', year: 'numeric' });
}

function isOverdue(dueDate: Date | string | null): boolean {
  return isDateOverdue(dueDate);
}

export function TaskDetailModal({
  task,
  columns = [],
  members,
  teamSlug,
  boardSlug,
  descriptionHtml: safeDescriptionHtml,
  checklist,
  activity,
  comments = [],
  labels = [],
  teamLabels = [],
  attachments = [],
  links = [],
  currentUserId = '',
  canModerate = false,
  canEdit = true,
  canDeleteTask = true,
}: PropsWithChildren<TaskDetailProps>) {
  return (
    <Modal title="Task Details" closeMode="flush">
      <div class="modal-errors" aria-live="polite"></div>
      <div class="task-detail-content task-detail-layout">
        {/* Main column: Title, Description, Checklist, Attachments, Comments, Activity */}
        <div class="task-detail-main">
          {/* Title with inline edit */}
          <div class="task-detail-field">
            <label for="taskTitleInput">
              Title {canEdit && <span class="autosave-hint">Auto-saves on blur</span>}
            </label>
            <input
              type="text"
              id="taskTitleInput"
              value={task.title}
              hx-patch={`/tasks/${task.id}/title`}
              hx-swap="none"
              hx-trigger="change"
              name="title"
              required
              disabled={!canEdit}
              minlength="2"
              maxlength="200"
            />
          </div>

          {/* Description with inline edit (Write/Preview — Markdown supported) */}
          <div class="task-detail-field" x-data="{ descMode: 'write' }">
            <label for="taskDescriptionInput">Description</label>
            {/* biome-ignore lint/a11y/useSemanticElements: toggle group needs div for flex layout */}
            <div class="md-toggle-group" role="group" aria-label="Description mode">
              <button
                type="button"
                class="md-toggle active"
                aria-pressed="true"
                {...alpine({
                  ':class': "{ active: descMode === 'write' }",
                  ':aria-pressed': "descMode === 'write' ? 'true' : 'false'",
                  '@click': "descMode='write'",
                })}
              >
                Write
              </button>
              <button
                type="button"
                class="md-toggle"
                aria-pressed="false"
                {...alpine({
                  ':class': "{ active: descMode === 'preview' }",
                  ':aria-pressed': "descMode === 'preview' ? 'true' : 'false'",
                  '@click': "descMode='preview'",
                })}
                hx-post="/markdown-preview"
                hx-target=".markdown-preview"
                hx-swap="innerHTML"
                hx-include="#taskDescriptionInput"
              >
                Preview
              </button>
            </div>
            <textarea
              safe
              id="taskDescriptionInput"
              x-show="descMode==='write'"
              rows="4"
              placeholder="Add a description... (Markdown: **bold**, *italic*, - lists, [link](https://...), # headings)"
              hx-patch={`/tasks/${task.id}/description`}
              hx-swap="none"
              hx-trigger="change"
              disabled={!canEdit}
              name="description"
            >
              {task.description || ''}
            </textarea>
            <div class="markdown-preview" x-show="descMode==='preview'" x-cloak>
              {safeDescriptionHtml}
              {!task.description && (
                <p class="text-muted" style="font-style:italic;">
                  Nothing to preview yet.
                </p>
              )}
            </div>
          </div>

          {/* Checklist */}
          <div class="task-detail-field">
            <ChecklistSection checklist={checklist} taskId={task.id} canEdit={canEdit} />
          </div>

          {/* Links */}
          <div class="task-detail-field">
            <span class="field-heading">Links</span>
            <ul id="task-links" class="task-links">
              {links.map((l) => (
                <TaskLinkItem
                  link={l}
                  canDelete={canEdit && (canModerate || l.createdBy === currentUserId)}
                />
              ))}
            </ul>
            {canEdit && (
              <form
                method="post"
                class="link-add-form"
                hx-post={`/tasks/${task.id}/links`}
                hx-target="#task-links"
                hx-swap="beforeend"
                data-reset-on-success
              >
                <label for="taskLinkUrlInput" class="sr-only">
                  Link URL
                </label>
                <input
                  type="url"
                  id="taskLinkUrlInput"
                  name="url"
                  placeholder="https://github.com/org/repo/pull/42"
                  maxlength="2048"
                  required
                />
                <label for="taskLinkTitleInput" class="sr-only">
                  Link label (optional)
                </label>
                <input
                  type="text"
                  id="taskLinkTitleInput"
                  name="title"
                  placeholder="Label (optional, e.g. PR #42)"
                  maxlength="120"
                />
                <button type="submit" class="secondary outline">
                  Add Link
                </button>
              </form>
            )}
          </div>

          {/* Attachments */}
          <div class="task-detail-field">
            <span class="field-heading">Attachments</span>
            <ul id="task-attachments" class="task-attachments">
              {attachments.map((a) => (
                <TaskAttachmentItem
                  attachment={a}
                  canDelete={canEdit && (canModerate || a.userId === currentUserId)}
                />
              ))}
            </ul>
            {canEdit && (
              <>
                <form
                  method="post"
                  class="attachment-upload-form"
                  hx-post={`/tasks/${task.id}/attachments`}
                  hx-encoding="multipart/form-data"
                  hx-target="#task-attachments"
                  hx-swap="beforeend"
                  data-reset-on-success
                >
                  <label for="taskAttachmentInput" class="sr-only">
                    Choose file to attach (max 10 MB)
                  </label>
                  <input type="file" id="taskAttachmentInput" name="file" required />
                  <button type="submit" class="secondary outline">
                    Upload
                  </button>
                </form>
                <small class="field-hint">Max file size: 10 MB</small>
              </>
            )}
          </div>

          {/* Comments */}
          <div class="task-detail-field">
            <span class="field-heading">Comments</span>
            <ul id="task-comments" class="task-comments">
              {comments.map((c) => (
                <TaskCommentItem
                  comment={c}
                  canDelete={canEdit && (canModerate || c.userId === currentUserId)}
                />
              ))}
            </ul>
            {canEdit && (
              <form
                method="post"
                class="comment-add-form"
                hx-post={`/tasks/${task.id}/comments`}
                hx-target="#task-comments"
                hx-swap="beforeend"
                data-reset-on-success
              >
                <label for="taskCommentInput" class="sr-only">
                  Write a comment
                </label>
                <textarea
                  id="taskCommentInput"
                  name="body"
                  rows="3"
                  maxlength="2000"
                  placeholder="Write a comment…"
                  required
                ></textarea>
                <div class="comment-form-actions">
                  <button type="submit" class="comment-submit-btn">
                    Post Comment
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Activity log */}
          {activity.length > 0 && (
            <details class="task-detail-field activity-details" open>
              <summary>
                <span class="field-heading">Activity</span> ({activity.length})
              </summary>
              <ul class="activity-log">
                {activity.map((entry) => (
                  <li class="activity-entry">
                    <span class="activity-dot"></span>
                    <span class="activity-text">
                      <strong safe>{entry.userName || 'Someone'}</strong>{' '}
                      <span safe>{entry.event}</span>
                      {entry.detail ? (
                        <>
                          : <em safe>{entry.detail}</em>
                        </>
                      ) : null}
                      <small>
                        <time
                          datetime={new Date(entry.createdAt).toISOString()}
                          data-local-time="datetime"
                        >
                          {new Date(entry.createdAt).toLocaleString()}
                        </time>
                      </small>
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>

        {/* Sidebar column: Status/Column, Priority, Assignee, Due Date, Labels, Metadata */}
        <aside class="task-detail-sidebar">
          {columns.length > 0 && (
            <div class="task-detail-field">
              <label for="taskColumnSelect">Status / Column</label>
              <select
                id="taskColumnSelect"
                name="columnId"
                hx-post={`/tasks/${task.id}/move`}
                hx-swap="none"
                hx-vals='{"inline":"true"}'
                hx-trigger="change"
                disabled={!canEdit}
              >
                {columns.map((col) => (
                  <option safe value={col.id} selected={task.columnId === col.id}>
                    {col.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Priority (reuses PriorityField fragment) */}
          <PriorityField
            priority={task.priority as TaskPriority}
            taskId={task.id}
            disabled={!canEdit}
          />

          {/* Assignee with inline edit */}
          <div class="task-detail-field">
            <label for="taskAssigneeSelect">Assignee</label>
            <select
              id="taskAssigneeSelect"
              hx-patch={`/tasks/${task.id}/assignee`}
              hx-target="#taskAssigneeDisplay"
              hx-swap="outerHTML"
              name="assigneeId"
              disabled={!canEdit}
            >
              <option value="">Unassigned</option>
              {members.map((member) => (
                <option safe value={member.user.id} selected={task.assigneeId === member.user.id}>
                  {member.user.displayName}
                </option>
              ))}
            </select>
            <div id="taskAssigneeDisplay" class="assignee-display">
              {task.assigneeName ? (
                <>
                  <img
                    src={`/api/avatar/${task.assigneeAvatarSeed || task.assigneeId}?name=${encodeURIComponent(task.assigneeName)}`}
                    alt={task.assigneeName}
                    class="avatar-small"
                  />
                  <span safe>{task.assigneeName}</span>
                </>
              ) : (
                <span class="unassigned">Unassigned</span>
              )}
            </div>
          </div>

          {/* Due Date with inline edit + Clear button */}
          <div class="task-detail-field">
            <div class="field-label-row">
              <label for="taskDueDateInput">Due Date</label>
              {canEdit && (
                <button
                  id="taskDueDateClearBtn"
                  type="button"
                  class="link-btn"
                  data-action="clear-due-date"
                  aria-label="Clear due date"
                  hidden={!task.dueDate}
                >
                  Clear
                </button>
              )}
            </div>
            <input
              type="date"
              id="taskDueDateInput"
              value={formatDate(task.dueDate)}
              hx-patch={`/tasks/${task.id}/dueDate`}
              hx-target="#taskDueDateDisplay"
              hx-swap="outerHTML"
              disabled={!canEdit}
              name="dueDate"
            />
            <div
              id="taskDueDateDisplay"
              class={`due-date-display ${isOverdue(task.dueDate) ? 'overdue' : ''}`}
            >
              {task.dueDate ? (
                <>
                  {isOverdue(task.dueDate) && <span class="overdue-badge">Overdue:</span>}
                  <time safe datetime={toDateOnly(task.dueDate)}>
                    {formatDateDisplay(task.dueDate)}
                  </time>
                </>
              ) : (
                <span class="no-date">No due date</span>
              )}
            </div>
          </div>

          {/* Labels */}
          <div class="task-detail-field">
            <span class="field-heading">Labels</span>
            <TaskLabelsList taskId={task.id} labels={labels} canEdit={canEdit} />
            {canEdit && (
              <form
                method="post"
                class="label-add-form"
                hx-post={`/tasks/${task.id}/labels`}
                hx-target="#task-labels-list"
                hx-swap="outerHTML"
                data-reset-on-success
              >
                {teamLabels.length > 0 && (
                  <>
                    <label for="existingLabelSelect" class="sr-only">
                      Choose an existing label
                    </label>
                    <select id="existingLabelSelect" name="labelId">
                      <option value="">Existing label…</option>
                      {teamLabels.map((l) => (
                        <option safe value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                <div class="label-new-row">
                  <label for="newLabelName" class="sr-only">
                    New label name
                  </label>
                  <input
                    type="text"
                    id="newLabelName"
                    name="name"
                    placeholder="New label name"
                    maxlength="40"
                  />
                  <label for="newLabelColor" class="sr-only">
                    Label color
                  </label>
                  <input
                    type="color"
                    id="newLabelColor"
                    name="color"
                    value="#6366f1"
                    title="Color"
                  />
                </div>
                <button type="submit" class="secondary outline">
                  Add label
                </button>
              </form>
            )}
          </div>

          {/* Metadata (read-only) */}
          <div class="task-detail-meta">
            <small>
              Created by <span safe>{task.creatorName}</span> on{' '}
              <time datetime={new Date(task.createdAt).toISOString()} data-local-time="date">
                {new Date(task.createdAt).toLocaleDateString()}
              </time>
            </small>
            <small safe class="task-id-ref">
              ID: {task.id}
            </small>
          </div>
        </aside>
      </div>

      <div class="form-actions task-detail-footer">
        <div>
          {task.archived ? (
            canModerate ? (
              <form
                method="post"
                hx-post={`/tasks/${task.id}/purge`}
                hx-target="dialog[open] .modal-errors"
                hx-swap="none"
                hx-confirm="Permanently delete this archived task? This cannot be undone."
              >
                <button type="submit" class="contrast danger">
                  Delete forever
                </button>
              </form>
            ) : null
          ) : canEdit && canDeleteTask ? (
            <form
              method="post"
              hx-post={`/teams/${teamSlug}/boards/${boardSlug}/tasks/${task.id}/delete`}
              hx-target="dialog[open] .modal-errors"
              hx-swap="innerHTML"
              hx-confirm="Are you sure you want to delete this task? This action cannot be undone."
            >
              <button type="submit" class="contrast danger">
                Delete Task
              </button>
            </form>
          ) : null}
        </div>
        <div class="task-detail-footer-right">
          {canEdit && (
            <>
              <button
                type="button"
                class="secondary"
                hx-post={`/tasks/${task.id}/${task.archived ? 'unarchive' : 'archive'}`}
                hx-swap="none"
                title={task.archived ? 'Restore this task' : 'Hide this task without deleting'}
              >
                {task.archived ? 'Unarchive' : 'Archive'}
              </button>
              <button
                type="button"
                class="secondary"
                hx-post={`/tasks/${task.id}/duplicate`}
                hx-swap="none"
                title="Create a copy of this task"
              >
                Duplicate
              </button>
            </>
          )}
          <button
            type="button"
            class="secondary"
            data-task-id={task.id}
            data-copy-path={`/tasks/${task.id}`}
            data-copy-prompt="Copy this link:"
          >
            Copy Link
          </button>
          <button type="button" class="secondary" data-modal-close="flush">
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}
