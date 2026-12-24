import { deriveLinkTitle, getLinkHost } from '../../services/link.service';
import { contrastTextColor } from '../../utils/html';

function TrashIcon() {
  return (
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
  );
}

function LinkIcon() {
  return (
    <svg
      aria-hidden="true"
      class="item-leading-icon"
      width="14"
      height="14"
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
  );
}

function ExternalLinkIcon() {
  return (
    <svg
      aria-hidden="true"
      class="external-link-icon"
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
      <polyline points="15 3 21 3 21 9"></polyline>
      <line x1="10" y1="14" x2="21" y2="3"></line>
    </svg>
  );
}

function PaperclipIcon() {
  return (
    <svg
      aria-hidden="true"
      class="item-leading-icon"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"></path>
    </svg>
  );
}

interface TaskCommentProps {
  comment: {
    id: string;
    userId: string;
    userName: string;
    body: string;
    createdAt: Date;
  };
  canDelete: boolean;
}

export function TaskCommentItem({ comment, canDelete }: TaskCommentProps) {
  const iso = new Date(comment.createdAt).toISOString();
  return (
    <li id={`comment-${comment.id}`} class="task-comment">
      <div class="comment-header">
        <strong safe>{comment.userName}</strong>
        <div class="comment-header-meta">
          <small>
            <time datetime={iso} data-local-time="datetime">
              {new Date(comment.createdAt).toLocaleString()}
            </time>
          </small>
          {canDelete ? (
            <button
              type="button"
              class="icon-btn-danger comment-delete"
              hx-post={`/comments/${comment.id}/delete`}
              hx-target={`#comment-${comment.id}`}
              hx-swap="outerHTML"
              hx-confirm="Delete this comment?"
              aria-label="Delete comment"
              title="Delete comment"
            >
              <TrashIcon />
            </button>
          ) : null}
        </div>
      </div>
      <p safe class="comment-body">
        {comment.body}
      </p>
    </li>
  );
}

interface TaskLabelsListProps {
  taskId: string;
  labels: Array<{ id: string; name: string; color: string }>;
  canEdit?: boolean;
}

export function TaskLabelsList({ taskId, labels, canEdit = true }: TaskLabelsListProps) {
  return (
    <div id="task-labels-list" class="task-labels">
      {labels.map((l) => (
        <span
          class="task-label"
          style={`--label-color:${l.color};background:${l.color};color:${contrastTextColor(l.color)}`}
        >
          <span safe>{l.name}</span>
          {canEdit ? (
            <button
              type="button"
              class="label-remove"
              style={`color:${contrastTextColor(l.color)}`}
              hx-delete={`/tasks/${taskId}/labels/${l.id}`}
              hx-target="closest .task-label"
              hx-swap="outerHTML"
              aria-label="Remove label"
            >
              ×
            </button>
          ) : null}
        </span>
      ))}
    </div>
  );
}

interface TaskLinkItemProps {
  link: {
    id: string;
    url: string;
    title: string | null;
  };
  canDelete?: boolean;
}

export function TaskLinkItem({ link, canDelete = true }: TaskLinkItemProps) {
  const safeHref = /^https?:\/\//i.test(link.url) ? link.url : '#';
  const displayTitle = link.title || deriveLinkTitle(link.url);
  const host = getLinkHost(link.url);

  return (
    <li id={`link-${link.id}`} class="task-link-item">
      <LinkIcon />
      <a href={safeHref} target="_blank" rel="noopener noreferrer" class="task-link-main">
        <span safe class="task-link-title">
          {displayTitle}
        </span>
        {host && host !== displayTitle ? (
          <small safe class="task-link-host">
            {host}
          </small>
        ) : null}
        <ExternalLinkIcon />
      </a>
      {canDelete ? (
        <button
          type="button"
          class="icon-btn-danger link-remove"
          hx-delete={`/links/${link.id}`}
          hx-target={`#link-${link.id}`}
          hx-swap="outerHTML"
          hx-confirm="Remove this link?"
          aria-label="Remove link"
          title="Remove link"
        >
          <TrashIcon />
        </button>
      ) : null}
    </li>
  );
}

interface TaskAttachmentProps {
  attachment: {
    id: string;
    filename: string;
    sizeBytes: number;
  };
  canDelete?: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function TaskAttachmentItem({ attachment, canDelete = true }: TaskAttachmentProps) {
  return (
    <li id={`att-${attachment.id}`} class="task-attachment-item">
      <PaperclipIcon />
      <a safe href={`/attachments/${attachment.id}/download`} class="attachment-name">
        {attachment.filename}
      </a>
      <small class="attachment-size">({formatBytes(attachment.sizeBytes)})</small>
      {canDelete ? (
        <button
          type="button"
          class="icon-btn-danger attachment-remove"
          hx-delete={`/attachments/${attachment.id}`}
          hx-target={`#att-${attachment.id}`}
          hx-swap="outerHTML"
          hx-confirm="Remove this attachment?"
          aria-label="Remove attachment"
          title="Remove attachment"
        >
          <TrashIcon />
        </button>
      ) : null}
    </li>
  );
}
