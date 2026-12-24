import type { PropsWithChildren } from '@kitajs/html';
import { alpine } from '../../utils/html';
import { BoardColumns } from '../fragments/board-columns';

interface BoardPageBoard {
  id: string;
  name: string;
  description: string | null;
  slug: string;
}

interface BoardPageColumn {
  id: string;
  name: string;
  color: string | null;
  wipLimit: number | null;
}

interface BoardPageProps {
  board: BoardPageBoard;
  teamName?: string;
  teamSlug: string;
  teamBoards?: Array<{ slug: string; name: string }>;
  teamLabels?: Array<{ id: string; name: string; color: string }>;
  teamMembers?: Array<{ id: string; displayName: string }>;
  columns: BoardPageColumn[];
  user: { id: string; avatarSeed: string; displayName: string };
  filterAssigned: boolean;
  filterPriority?: string;
  filterLabel?: string;
  filterAssignee?: string;
  searchQuery: string;
  showArchived: boolean;
  openTaskId: string | null;
  /** Team admin/owner — structural board/column controls */
  canAdmin?: boolean;
  /** Owner/admin/member — false for read-only viewers */
  canEdit?: boolean;
  archivedCount?: number;
}

export function BoardPage({
  board,
  teamName,
  teamSlug,
  teamBoards = [],
  teamLabels = [],
  teamMembers = [],
  columns,
  user,
  filterAssigned,
  filterPriority = '',
  filterLabel = '',
  filterAssignee = '',
  searchQuery,
  showArchived,
  openTaskId,
  canAdmin = false,
  canEdit = true,
  archivedCount = 0,
}: PropsWithChildren<BoardPageProps>) {
  const tasksQs = [
    filterAssigned ? 'assigned=true' : '',
    searchQuery ? `q=${encodeURIComponent(searchQuery)}` : '',
    showArchived ? 'archived=true' : '',
    filterPriority ? `priority=${encodeURIComponent(filterPriority)}` : '',
    filterLabel ? `label=${encodeURIComponent(filterLabel)}` : '',
    filterAssignee ? `assignee=${encodeURIComponent(filterAssignee)}` : '',
  ]
    .filter(Boolean)
    .join('&');
  const tasksQuery = tasksQs ? `?${tasksQs}` : '';
  const hasFilters = Boolean(
    searchQuery.trim() || filterAssigned || filterPriority || filterLabel || filterAssignee
  );

  const boardBase = `/teams/${teamSlug}/boards/${board.slug}`;

  return (
    <>
      {/* WebSocket wrapper — separate from Alpine x-data to avoid conflicts */}
      <div hx-ext="ws" ws-connect={`/ws/board?boardId=${board.id}`}>
        {/* Screen-reader-only live region for board change announcements */}
        <div
          class="sr-only"
          aria-live="polite"
          aria-atomic="true"
          x-data="boardAnnouncements"
          {...alpine({ 'x-text': 'announcement' })}
        ></div>

        <div class="board-page">
          <nav class="board-breadcrumb" aria-label="Breadcrumb">
            <a safe href={`/teams/${teamSlug}`} class="breadcrumb-team">
              ← {teamName || teamSlug}
            </a>
            {teamBoards.length > 1 ? (
              <>
                <span class="breadcrumb-sep" aria-hidden="true">
                  /
                </span>
                <select class="board-switcher" aria-label="Switch board" data-navigate-on-change>
                  {teamBoards.map((b) => (
                    <option
                      safe
                      value={`/teams/${teamSlug}/boards/${b.slug}`}
                      selected={b.slug === board.slug}
                    >
                      {b.name}
                    </option>
                  ))}
                </select>
              </>
            ) : null}

            {/* Presence bar — inline with breadcrumb to save vertical space */}
            <div
              class="presence-bar"
              x-data="boardPresence"
              x-cloak
              role="status"
              aria-label="Users currently viewing this board"
              aria-live="polite"
              data-current-user-id={user.id}
            >
              <template {...alpine({ 'x-for': 'u in activeUsers', ':key': 'u.userId' })}>
                <img
                  alt=""
                  class="avatar-small presence-avatar"
                  {...alpine({
                    ':src': 'avatarUrl(u)',
                    ':alt': 'u.name',
                    ':title': 'u.name',
                  })}
                />
              </template>
            </div>
          </nav>

          <header class="board-header">
            <div class="board-header-left">
              <h1 safe>{board.name}</h1>
              {board.description ? <p safe>{board.description}</p> : null}
            </div>
            <div class="board-toolbar">
              {showArchived && <input type="hidden" name="archived" value="true" />}
              <input
                type="search"
                name="q"
                placeholder="Search tasks… (/)"
                value={searchQuery}
                class="board-search"
                aria-label="Search tasks on this board"
                hx-get={boardBase}
                hx-target=".kanban-board"
                hx-swap="innerHTML"
                hx-trigger="input changed delay:400ms, search"
                hx-include="closest .board-toolbar"
                hx-push-url="true"
                hx-indicator="#search-spinner"
              />
              <span id="search-spinner" class="htmx-indicator search-spinner" aria-hidden="true">
                ⏳
              </span>
              <select
                name="priority"
                class="board-filter-select"
                aria-label="Filter by priority"
                hx-get={boardBase}
                hx-target=".kanban-board"
                hx-swap="innerHTML"
                hx-trigger="change"
                hx-include="closest .board-toolbar"
                hx-push-url="true"
              >
                <option value="">All priorities</option>
                <option value="urgent" selected={filterPriority === 'urgent'}>
                  Urgent
                </option>
                <option value="high" selected={filterPriority === 'high'}>
                  High
                </option>
                <option value="medium" selected={filterPriority === 'medium'}>
                  Medium
                </option>
                <option value="low" selected={filterPriority === 'low'}>
                  Low
                </option>
              </select>
              {teamLabels.length > 0 && (
                <select
                  name="label"
                  class="board-filter-select"
                  aria-label="Filter by label"
                  hx-get={boardBase}
                  hx-target=".kanban-board"
                  hx-swap="innerHTML"
                  hx-trigger="change"
                  hx-include="closest .board-toolbar"
                  hx-push-url="true"
                >
                  <option value="">All labels</option>
                  {teamLabels.map((l) => (
                    <option safe value={l.id} selected={filterLabel === l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              )}
              {teamMembers.length > 1 && (
                <select
                  name="assignee"
                  class="board-filter-select"
                  aria-label="Filter by assignee"
                  hx-get={boardBase}
                  hx-target=".kanban-board"
                  hx-swap="innerHTML"
                  hx-trigger="change"
                  hx-include="closest .board-toolbar"
                  hx-push-url="true"
                >
                  <option value="">Anyone</option>
                  <option value="unassigned" selected={filterAssignee === 'unassigned'}>
                    Unassigned
                  </option>
                  {teamMembers.map((m) => (
                    <option safe value={m.id} selected={filterAssignee === m.id}>
                      {m.displayName}
                    </option>
                  ))}
                </select>
              )}
              <label class="filter-toggle">
                <input
                  type="checkbox"
                  name="assignedToMe"
                  hx-get={boardBase}
                  hx-target=".kanban-board"
                  hx-swap="innerHTML"
                  hx-include="closest .board-toolbar"
                  hx-push-url="true"
                  checked={filterAssigned}
                />
                <span>My tasks</span>
              </label>
              <a
                safe
                href={`${boardBase}${showArchived ? '' : '?archived=true'}`}
                class={`outline secondary board-btn${showArchived ? ' active-archive' : ''}`}
                title="Show or hide archived tasks (recycle bin)"
              >
                {showArchived
                  ? 'Exit archive'
                  : `Archived${archivedCount > 0 ? ` (${archivedCount})` : ''}`}
              </a>
              {canAdmin && showArchived && archivedCount > 0 && (
                <form
                  method="post"
                  hx-post={`${boardBase}/archived/purge`}
                  hx-swap="none"
                  hx-confirm="Permanently delete ALL archived tasks on this board? This cannot be undone."
                  style="display:inline"
                >
                  <button type="submit" class="outline board-btn danger">
                    Empty archive
                  </button>
                </form>
              )}
              {canAdmin && (
                <button
                  type="button"
                  id="bulk-toggle"
                  class="outline secondary board-btn"
                  aria-pressed="false"
                  title="Select tasks to delete in bulk"
                >
                  Select
                </button>
              )}
              {canAdmin && (
                <button
                  type="button"
                  hx-get={`${boardBase}/edit`}
                  hx-target="#modal-container"
                  class="outline secondary board-btn"
                >
                  Edit Board
                </button>
              )}
              <button
                type="button"
                id="shortcuts-help-btn"
                class="outline secondary board-btn shortcuts-btn"
                aria-label="Keyboard shortcuts"
                title="Keyboard shortcuts (?)"
              >
                ?
              </button>
              <form
                method="post"
                id="bulk-delete-form"
                class="bulk-delete-form"
                hx-post={`/boards/${board.id}/tasks/bulk-delete`}
                hx-swap="none"
                hx-confirm="Delete all selected tasks?"
              >
                <input type="hidden" name="taskIds" id="bulk-taskIds" />
                <button type="submit" class="outline board-btn danger">
                  Delete <span id="bulk-count">0</span>
                </button>
              </form>
            </div>
          </header>

          <div id="board-filter-banner">
            {!canEdit && (
              <div class="board-mode-banner readonly-banner" role="status">
                <span>You have view-only access to this board.</span>
              </div>
            )}

            {showArchived && (
              <div class="board-mode-banner" role="status">
                <span>
                  Viewing archived tasks. Drag-and-drop is paused while viewing the archive.
                </span>
                <a href={boardBase}>Back to active board</a>
              </div>
            )}

            {hasFilters && !showArchived && (
              <div class="board-mode-banner filter-banner" role="status">
                <span>Filters are active — drag-and-drop reordering is paused.</span>
                <a href={boardBase}>Clear filters</a>
              </div>
            )}
          </div>

          <div
            class="kanban-board"
            data-board-id={board.id}
            data-open-task-id={openTaskId || undefined}
            data-readonly={!canEdit ? 'true' : undefined}
          >
            <BoardColumns
              boardBase={boardBase}
              columns={columns}
              tasksQuery={tasksQuery}
              canAdmin={canAdmin}
              canEdit={canEdit}
              hasFilters={hasFilters}
              showArchived={showArchived}
            />
          </div>
        </div>
      </div>

      <dialog id="shortcuts-dialog" aria-labelledby="shortcuts-title">
        <article class="shortcuts-article">
          <header>
            <h3 id="shortcuts-title">Keyboard Shortcuts</h3>
            <button
              type="button"
              class="close"
              aria-label="Close"
              data-modal-close="remove"
            ></button>
          </header>
          <dl class="shortcuts-list">
            <div>
              <dt>
                <kbd>/</kbd>
              </dt>
              <dd>Focus board search</dd>
            </div>
            <div>
              <dt>
                <kbd>n</kbd>
              </dt>
              <dd>New task in first column</dd>
            </div>
            <div>
              <dt>
                <kbd>Esc</kbd>
              </dt>
              <dd>Save and close open modal</dd>
            </div>
            <div>
              <dt>
                <kbd>?</kbd>
              </dt>
              <dd>Show this shortcuts guide</dd>
            </div>
          </dl>
        </article>
      </dialog>

      <div id="modal-container"></div>
    </>
  );
}
