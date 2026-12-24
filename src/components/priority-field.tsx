import type { PropsWithChildren } from '@kitajs/html';
import { TASK_PRIORITIES, type TaskPriority } from '../models/task.model';

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

export function PriorityField({
  priority,
  taskId,
  disabled = false,
}: PropsWithChildren<{ priority: TaskPriority; taskId: string; disabled?: boolean }>) {
  return (
    <div class="task-detail-field">
      <div class="field-label-row">
        <label for="taskPrioritySelect">Priority</label>
        <span class={`priority-indicator priority-${priority}`} aria-hidden="true"></span>
      </div>
      <select
        id="taskPrioritySelect"
        hx-patch={`/tasks/${taskId}/priority`}
        hx-target="closest .task-detail-field"
        hx-swap="outerHTML"
        name="priority"
        disabled={disabled}
      >
        {TASK_PRIORITIES.map((p) => (
          <option safe value={p} selected={priority === p}>
            {PRIORITY_LABELS[p]}
          </option>
        ))}
      </select>
    </div>
  );
}
