import { describe, expect, test } from 'bun:test';
import { parseCookie } from '../../src/utils/cookie';

describe('parseCookie (Bun.CookieMap)', () => {
  test('returns null for null/empty headers and missing cookies', () => {
    expect(parseCookie(null, 'session_id')).toBeNull();
    expect(parseCookie('', 'session_id')).toBeNull();
    expect(parseCookie('other=value', 'session_id')).toBeNull();
  });

  test('parses single, multiple, and value-with-equals cookies', () => {
    expect(parseCookie('session_id=abc123', 'session_id')).toBe('abc123');
    expect(parseCookie('theme=dark; session_id=xyz-789; foo=bar', 'session_id')).toBe('xyz-789');
    expect(parseCookie('sig=a=b=c; other=1', 'sig')).toBe('a=b=c');
  });

  test('returns null for empty cookie values', () => {
    expect(parseCookie('session_id=; theme=light', 'session_id')).toBeNull();
  });
});
