// A path in this app, never another host.
export function nextPath(raw: unknown): string | undefined {
  // URL drops tabs, which could hide a second slash.
  if (typeof raw !== "string" || !/^\/[^/\\\s]/.test(raw) || raw.startsWith("/login"))
    return undefined
  return raw
}
