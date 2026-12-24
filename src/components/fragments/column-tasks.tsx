import type { TaskCardTask } from '../task-card';
import { TaskCard } from '../task-card';

interface ColumnTasksProps {
  columnId: string;
  tasks: TaskCardTask[];
  hasFilters?: boolean;
  showArchived?: boolean;
  canEdit?: boolean;
  canSelect?: boolean;
}

export function ColumnTasks({
  columnId,
  tasks,
  hasFilters = false,
  showArchived = false,
  canEdit = true,
  canSelect = true,
}: ColumnTasksProps) {
  return (
    <>
      {tasks.length === 0 ? (
        <p class="empty-column">
          {showArchived ? (
            hasFilters ? (
              'No archived tasks match your filters.'
            ) : (
              'No archived tasks in this column.'
            )
          ) : hasFilters ? (
            'No matching tasks.'
          ) : canEdit ? (
            <>
              No tasks yet. Click <strong>+ Add Task</strong> to create one.
            </>
          ) : (
            'No tasks yet.'
          )}
        </p>
      ) : (
        tasks.map((task) => <TaskCard task={task} canEdit={canEdit} canSelect={canSelect} />)
      )}

      {columnId ? (
        <div
          class="column-tasks-meta"
          hidden
          data-column-id={columnId}
          data-task-count={tasks.length}
        ></div>
      ) : null}
    </>
  );
}
