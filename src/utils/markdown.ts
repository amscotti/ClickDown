import { randomBytes } from 'node:crypto';

// A tiny, SAFE markdown renderer for task descriptions.
//
// Security model: we HTML-escape the entire input FIRST via Bun.escapeHTML, so
// any user-supplied HTML/tags are neutralized. Only then do we apply markdown
// formatting on the escaped text. Because the transformations only ever INSERT
// known-safe tags (<strong>, <em>, <code>, <a>, <h1..6>, <ul>, <ol>, <li>,
// <br>, <p>), there is no way for untrusted input to inject markup or attributes.

// Apply inline formatting (bold, italic, code, links) to an already-escaped line.
function renderInline(line: string, sentinel: string): string {
  // Extract inline code spans and rendered links into collision-free placeholders
  // FIRST, so bold/italic never corrupt URLs or code contents.
  const slots: string[] = [];
  const stash = (html: string) => {
    const idx = slots.length;
    slots.push(html);
    return `${sentinel}${idx}${sentinel}`;
  };

  let out = line.replace(/`([^`]+)`/g, (_m, code: string) => stash(`<code>${code}</code>`));
  // Links: [text](http(s)://url) — only allow http(s) URLs (no javascript: scheme)
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, text: string, url: string) =>
    stash(`<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`)
  );
  // Bold **text** before italic *text*
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  // Restore stashed code/link HTML
  const restoreRe = new RegExp(`${sentinel}(\\d+)${sentinel}`, 'g');
  out = out.replace(restoreRe, (_m, i: string) => slots[Number(i)] ?? '');
  return out;
}

/** Strip common Markdown formatting characters for compact plain-text previews (e.g. Kanban cards). */
export function stripMarkdown(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function renderMarkdown(input: string | null | undefined): string {
  if (!input?.trim()) return '';

  const sentinel = `__CDMD${randomBytes(6).toString('hex')}__`;
  const escaped = Bun.escapeHTML(input);
  const lines = escaped.split(/\r?\n/);
  const html: string[] = [];

  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) {
      html.push('</ul>');
      inUl = false;
    }
    if (inOl) {
      html.push('</ol>');
      inOl = false;
    }
  };

  for (const raw of lines) {
    const line = raw.trimEnd();

    if (line.trim() === '') {
      closeLists();
      continue;
    }

    // Headings
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      closeLists();
      const level = heading[1]?.length ?? 1;
      html.push(
        `<h${Math.min(Math.max(level, 1), 6)}>${renderInline(heading[2] ?? '', sentinel)}</h${Math.min(Math.max(level, 1), 6)}>`
      );
      continue;
    }

    // Unordered list item
    if (/^\s*[-*+]\s+/.test(line)) {
      if (inOl) {
        html.push('</ol>');
        inOl = false;
      }
      if (!inUl) {
        html.push('<ul>');
        inUl = true;
      }
      html.push(`<li>${renderInline(line.replace(/^\s*[-*+]\s+/, ''), sentinel)}</li>`);
      continue;
    }

    // Ordered list item
    const ol = line.match(/^\s*(\d+)\.\s+(.*)$/);
    if (ol) {
      if (inUl) {
        html.push('</ul>');
        inUl = false;
      }
      if (!inOl) {
        html.push('<ol>');
        inOl = true;
      }
      html.push(`<li>${renderInline(ol[2] ?? '', sentinel)}</li>`);
      continue;
    }

    // Regular paragraph line
    closeLists();
    html.push(`<p>${renderInline(line, sentinel)}</p>`);
  }

  closeLists();
  return html.join('\n');
}
