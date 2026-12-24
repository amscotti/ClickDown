import { describe, expect, mock, test } from 'bun:test';
import { createTestDatabase } from '../test-helper';

const testDb = createTestDatabase();
mock.module('../../src/config/database', () => ({ db: testDb }));

import {
  attachmentDisposition,
  clientIp,
  serveAvatar,
  setRequestPeerIp,
} from '../../src/utils/http';

describe('attachmentDisposition', () => {
  test('never emits CR/LF or quotes in the fallback filename', () => {
    const disposition = attachmentDisposition('evil"\r\nX-Injected: yes.txt');
    expect(disposition).not.toContain('\r');
    expect(disposition).not.toContain('\n');
    const fallback = disposition.match(/filename="([^"]*)"/)?.[1] ?? '';
    expect(fallback).not.toContain('"');
    expect(fallback).not.toContain('X-Injected:');
  });

  test('includes an RFC 5987 UTF-8 filename for non-ASCII names', () => {
    const disposition = attachmentDisposition('résumé 2026.pdf');
    expect(disposition).toContain("filename*=UTF-8''");
    expect(disposition).toContain(encodeURIComponent('résumé 2026.pdf'));
    const fallback = disposition.match(/filename="([^"]*)"/)?.[1] ?? '';
    expect(/^[\w.\- ]+$/.test(fallback)).toBe(true);
  });

  test('falls back to a generic name when nothing safe remains', () => {
    expect(attachmentDisposition('"\r\n')).toContain('filename="_"');
  });
});

describe('serveAvatar', () => {
  test('handles empty seed safely without emitting undefined color and sets SVG CSP', async () => {
    const res = serveAvatar(new URL('http://localhost/api/avatar/'));
    expect(res.headers.get('Content-Type')).toBe('image/svg+xml');
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'");
    const svg = await res.text();
    expect(svg).not.toContain('fill="undefined"');
    expect(svg).toContain('fill="#');
  });

  test('handles astral Unicode/emoji display names without splitting surrogates', async () => {
    const res = serveAvatar(new URL('http://localhost/api/avatar/seed1?name=%F0%9F%9A%80%20Team'));
    const svg = await res.text();
    expect(svg).toContain('🚀T');
  });
});

describe('clientIp', () => {
  test('uses peer IP from setRequestPeerIp when TRUST_PROXY is not true', () => {
    const prev = process.env.TRUST_PROXY;
    try {
      delete process.env.TRUST_PROXY;
      const req = new Request('http://localhost/login', {
        headers: { 'X-Forwarded-For': '1.2.3.4' },
      });
      setRequestPeerIp(req, '192.168.1.42');
      expect(clientIp(req)).toBe('192.168.1.42');
    } finally {
      if (prev === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = prev;
    }
  });

  test('uses rightmost X-Forwarded-For hop when TRUST_PROXY is true', () => {
    const prev = process.env.TRUST_PROXY;
    try {
      process.env.TRUST_PROXY = 'true';
      const req = new Request('http://localhost/login', {
        headers: { 'X-Forwarded-For': 'spoofed.ip, 10.0.0.99' },
      });
      expect(clientIp(req)).toBe('10.0.0.99');
    } finally {
      if (prev === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = prev;
    }
  });
});
