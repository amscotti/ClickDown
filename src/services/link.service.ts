import { nanoid } from 'nanoid';
import { db } from '../config/database';
import { ValidationError } from '../utils/errors';

export interface TaskLink {
  id: string;
  taskId: string;
  url: string;
  title: string | null;
  createdBy: string | null;
  createdAt: Date;
}

const MAX_URL_LENGTH = 2048;
const MAX_TITLE_LENGTH = 120;
const MAX_LINKS_PER_TASK = 50;

const IPV4_RE = /^(\d{1,3}\.){3}\d{1,3}$/;
const IPV6_RE = /^\[[0-9a-fA-F:]+\]$/;
const DOTTED_HOST_RE = /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/;

function isValidHostname(hostname: string): boolean {
  if (!hostname) return false;
  if (hostname.toLowerCase() === 'localhost') return true;
  if (IPV6_RE.test(hostname)) return true;
  if (IPV4_RE.test(hostname)) {
    return hostname.split('.').every((octet) => {
      const n = Number(octet);
      return Number.isInteger(n) && n >= 0 && n <= 255;
    });
  }
  if (DOTTED_HOST_RE.test(hostname)) {
    const labels = hostname.split('.');
    const last = labels.at(-1) ?? '';
    return (
      last.length >= 2 &&
      labels.every((l) => l.length > 0 && !l.startsWith('-') && !l.endsWith('-'))
    );
  }
  return false;
}

/**
 * Validate and normalize a user-supplied ticket link URL.
 * Accepts http/https URLs pointing to public domains, internal-network
 * dotted hosts (e.g. git.corp.local), localhost, or IPv4/IPv6 addresses.
 */
export function validateTaskLinkUrl(raw: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    throw new ValidationError('Please enter a URL');
  }
  if (trimmed.length > MAX_URL_LENGTH) {
    throw new ValidationError(`URL must be ${MAX_URL_LENGTH} characters or fewer`);
  }
  if (/\s/.test(trimmed)) {
    throw new ValidationError('URL must not contain whitespace');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError('Please enter a valid http:// or https:// URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ValidationError('Only http:// and https:// URLs are allowed');
  }

  if (parsed.username || parsed.password) {
    throw new ValidationError('URLs with embedded credentials are not allowed');
  }

  if (!isValidHostname(parsed.hostname)) {
    throw new ValidationError('Please enter a valid URL with a complete hostname');
  }

  return parsed.href;
}

export function getLinkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

export function deriveLinkTitle(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, '');
    const path = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    const combined = `${host}${path}`;
    return combined.length > 60 ? `${combined.slice(0, 59)}…` : combined;
  } catch {
    return url.length > 60 ? `${url.slice(0, 59)}…` : url;
  }
}

export class LinkService {
  listForTask(taskId: string): TaskLink[] {
    const rows = db
      .query(
        `SELECT id, task_id, url, title, created_by, created_at
         FROM task_links
         WHERE task_id = ?
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(taskId) as Array<{
      id: string;
      task_id: string;
      url: string;
      title: string | null;
      created_by: string | null;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      taskId: r.task_id,
      url: r.url,
      title: r.title,
      createdBy: r.created_by,
      createdAt: new Date(r.created_at),
    }));
  }

  getById(id: string): TaskLink | null {
    const row = db
      .query(
        `SELECT id, task_id, url, title, created_by, created_at
         FROM task_links
         WHERE id = ?`
      )
      .get(id) as
      | {
          id: string;
          task_id: string;
          url: string;
          title: string | null;
          created_by: string | null;
          created_at: string;
        }
      | undefined;

    if (!row) return null;
    return {
      id: row.id,
      taskId: row.task_id,
      url: row.url,
      title: row.title,
      createdBy: row.created_by,
      createdAt: new Date(row.created_at),
    };
  }

  add(taskId: string, userId: string | null, rawUrl: string, rawTitle?: string): TaskLink {
    const normalizedUrl = validateTaskLinkUrl(rawUrl);
    const trimmedTitle = (rawTitle ?? '').trim();
    if (trimmedTitle.length > MAX_TITLE_LENGTH) {
      throw new ValidationError(`Link title must be ${MAX_TITLE_LENGTH} characters or fewer`);
    }
    const title = trimmedTitle || null;

    const countRow = db
      .query('SELECT COUNT(*) as count FROM task_links WHERE task_id = ?')
      .get(taskId) as { count: number };
    if (countRow.count >= MAX_LINKS_PER_TASK) {
      throw new ValidationError(`Maximum of ${MAX_LINKS_PER_TASK} links per task reached`);
    }

    const id = nanoid();
    const now = new Date().toISOString();
    db.query(
      `INSERT INTO task_links (id, task_id, url, title, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, taskId, normalizedUrl, title, userId, now);

    return {
      id,
      taskId,
      url: normalizedUrl,
      title,
      createdBy: userId,
      createdAt: new Date(now),
    };
  }

  delete(id: string): void {
    db.query('DELETE FROM task_links WHERE id = ?').run(id);
  }
}

export const linkService = new LinkService();
