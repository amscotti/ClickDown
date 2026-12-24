interface BoardColumnsColumn {
  id: string;
  name: string;
  color: string | null;
  wipLimit: number | null;
}

interface BoardColumnsProps {
  boardBase: string;
  columns: BoardColumnsColumn[];
  tasksQuery: string;
  canAdmin: boolean;
  canEdit?: boolean;
  hasFilters?: boolean;
  showArchived?: boolean;
}

/**
 * Children of `.kanban-board`. Rendered standalone as the HTMX partial for
 * search/filter requests, so the board element itself (its Alpine state and
 * delegated drag listeners) is never replaced.
 */
export function BoardColumns({
  boardBase,
  columns,
  tasksQuery,
  canAdmin,
  canEdit = true,
  hasFilters = false,
  showArchived = false,
}: BoardColumnsProps) {
  return (
    <>
      {columns.map((column) => (
        <section
          class="kanban-column"
          data-column-id={column.id}
          data-wip-limit={column.wipLimit || 0}
        >
          <header
            class="column-header"
            style={column.color ? `--column-color: ${column.color}` : undefined}
          >
            <div class="column-header-left">
              {canAdmin && (
                <>
                  {/* biome-ignore lint/a11y/useFocusableInteractive: drag handle needs span for draggable API */}
                  {/* biome-ignore lint/a11y/useSemanticElements: drag handle needs span for draggable API */}
                  <span
                    class="column-drag-handle"
                    draggable="true"
                    role="button"
                    tabindex="0"
                    aria-label={`Drag to reorder column ${column.name}`}
                    title="Drag to reorder column"
                  >
                    ⋮⋮
                  </span>
                </>
              )}
              <h2 safe class="column-title">
                {column.name}
              </h2>
              <span
                class="task-count-group"
                title={
                  column.wipLimit && column.wipLimit > 0
                    ? `WIP limit: ${column.wipLimit}`
                    : 'Task count'
                }
              >
                <span class="task-count" id={`task-count-${column.id}`}>
                  0
                </span>
                {column.wipLimit && column.wipLimit > 0 ? (
                  <span class="wip-limit"> / {column.wipLimit}</span>
                ) : null}
              </span>
            </div>
            {canAdmin && (
              <div class="column-header-right">
                <button
                  type="button"
                  class="column-menu-btn"
                  hx-get={`${boardBase}/columns/${column.id}/edit`}
                  hx-target="#modal-container"
                  aria-label={`Options for column ${column.name}`}
                  title="Edit column"
                >
                  ⋮
                </button>
              </div>
            )}
          </header>

          <div
            id={`column-tasks-${column.id}`}
            class="column-tasks"
            data-column-id={column.id}
            hx-get={`${boardBase}/columns/${column.id}/tasks${tasksQuery}`}
            hx-trigger="load, task-updated from:body"
            hx-target="this"
            hx-swap="innerHTML"
          >
            <div class="loading-spinner">Loading tasks...</div>
          </div>

          {canEdit && (
            <footer class="column-footer">
              <button
                type="button"
                hx-get={`${boardBase}/tasks/new?columnId=${column.id}`}
                hx-target="#modal-container"
                class="secondary"
                aria-label={`Add task to ${column.name}`}
              >
                + Add Task
              </button>
            </footer>
          )}
        </section>
      ))}

      {canAdmin && !showArchived && !hasFilters && (
        <button
          type="button"
          hx-get={`${boardBase}/columns/new`}
          hx-target="#modal-container"
          class="add-column-btn"
        >
          + Add Column
        </button>
      )}
    </>
  );
}
