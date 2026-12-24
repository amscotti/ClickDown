const attempts = new Map<string, { count: number; resetAt: number }>();
const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_ATTEMPTS = 10;
const MAX_KEYS = 10_000;
const DISABLED = process.env.E2E_TEST === 'true';

export interface RateLimitOptions {
  max?: number;
  windowMs?: number;
}

function prune(now: number): void {
  for (const [key, entry] of attempts) {
    if (entry.resetAt <= now) attempts.delete(key);
  }
  while (attempts.size >= MAX_KEYS) {
    const oldest = attempts.keys().next().value;
    if (oldest === undefined) break;
    attempts.delete(oldest);
  }
}

export function checkRateLimit(key: string, opts?: RateLimitOptions): boolean {
  if (DISABLED) return true;
  const maxAttempts = opts?.max ?? DEFAULT_MAX_ATTEMPTS;
  const windowMs = opts?.windowMs ?? DEFAULT_WINDOW_MS;
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt <= now) {
    if (attempts.size >= MAX_KEYS) prune(now);
    attempts.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count++;
  return entry.count <= maxAttempts;
}

export function resetRateLimit(): void {
  attempts.clear();
}

export function clearRateLimit(key: string): void {
  attempts.delete(key);
}
