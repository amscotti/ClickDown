export function parseCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) {
    return null;
  }

  return new Bun.CookieMap(cookieHeader).get(name) || null;
}
