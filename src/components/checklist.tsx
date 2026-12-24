import type { PropsWithChildren } from '@kitajs/html';

export interface ChecklistItem {
  id: string;
  text: string;
  completed: boolean;
}

export function ChecklistSection({
  checklist,
  taskId,
  swapOob = false,
  canEdit = true,
}: PropsWithChildren<{
  checklist: ChecklistItem[];
  taskId: string;
  swapOob?: boolean;
  canEdit?: boolean;
}>) {
  const done = checklist.filter((c) => c.completed).length;
  const pct = checklist.length ? Math.round((done / checklist.length) * 100) : 0;

  return (
    <div id={`checklist-section-${taskId}`} {...(swapOob ? { 'hx-swap-oob': 'true' } : {})}>
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <span class="field-heading" style="margin-bottom:0;">
          Checklist
        </span>
        <small class="checklist-progress-label">
          {done}/{checklist.length}
        </small>
      </div>
      {checklist.length > 0 && (
        <div
          class="checklist-progress"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`Checklist progress: ${done} of ${checklist.length} complete`}
        >
          <div class="checklist-progress-bar" style={`width: ${pct}%`}></div>
        </div>
      )}
      <ul class="checklist" id={`checklist-${taskId}`}>
        {checklist.map((item) => (
          <ChecklistItem item={item} taskId={taskId} canEdit={canEdit} />
        ))}
      </ul>
      {canEdit && (
        <form
          method="post"
          class="checklist-add"
          hx-post={`/tasks/${taskId}/checklist`}
          hx-target={`#checklist-section-${taskId}`}
          hx-swap="outerHTML"
        >
          <label for={`checklist-new-${taskId}`} class="sr-only">
            Add a checklist item
          </label>
          <input
            id={`checklist-new-${taskId}`}
            type="text"
            name="text"
            placeholder="Add a checklist item…"
            maxlength="200"
            required
          />
          <button type="submit" class="secondary">
            Add
          </button>
        </form>
      )}
    </div>
  );
}

export function ChecklistItem({
  item,
  taskId,
  canEdit = true,
}: PropsWithChildren<{ item: ChecklistItem; taskId: string; canEdit?: boolean }>) {
  return (
    <li class={`checklist-item${item.completed ? ' completed' : ''}`}>
      <form
        method="post"
        hx-post={`/tasks/${taskId}/checklist/${item.id}/toggle`}
        hx-target={`#checklist-section-${taskId}`}
        hx-swap="outerHTML"
        class="checklist-toggle-form"
      >
        <input
          type="checkbox"
          id={`checklist-item-${item.id}`}
          name="completed"
          checked={item.completed}
          disabled={!canEdit}
          data-submit-on-change
        />
      </form>
      <label for={`checklist-item-${item.id}`} safe class="checklist-text">
        {item.text}
      </label>
      {canEdit && (
        <button
          type="button"
          class="icon-btn-danger checklist-delete"
          hx-post={`/tasks/${taskId}/checklist/${item.id}/delete`}
          hx-target={`#checklist-section-${taskId}`}
          hx-swap="outerHTML"
          hx-confirm="Delete this checklist item?"
          title="Delete item"
          aria-label="Delete checklist item"
        >
          <svg
            aria-hidden="true"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
            <path d="M10 11v6"></path>
            <path d="M14 11v6"></path>
            <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>
          </svg>
        </button>
      )}
    </li>
  );
}
