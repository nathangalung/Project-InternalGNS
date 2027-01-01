// Trimmed link, null clears, undefined skips.
export function storeLinkBody(
  typed: string,
  stored: string | undefined,
): string | null | undefined {
  const next = typed.trim()
  const prev = stored?.trim() ?? ""
  if (next === prev) return undefined
  return next || null
}

// Exact name match, any case.
export function findVendorByName<T extends { name: string }>(
  rows: readonly T[],
  name: string,
): T | undefined {
  const target = name.trim().toLocaleLowerCase("id-ID")
  if (!target) return undefined
  return rows.find((r) => r.name.trim().toLocaleLowerCase("id-ID") === target)
}
