// Business timezone, pinned DB session.
export const JAKARTA_TZ = "Asia/Jakarta"

export type DatePreset = "all" | "today" | "last-7-days" | "last-30-days" | "custom"

// Today in Jakarta, as YYYY-MM-DD.
export function todayInJakarta(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: JAKARTA_TZ }).format(new Date())
}

// Current year in Jakarta.
export function yearInJakarta(): number {
  return Number(todayInJakarta().slice(0, 4))
}

// Calendar day plus n days.
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

// Kustom opens on 30 days.
const PRESET_DAYS: Record<string, number> = {
  "last-7-days": 7,
  "last-30-days": 30,
  custom: 30,
}

// Server reads bounds as WIB days.
export function presetRange(preset: string): { start: string; end: string } {
  if (preset === "all") return { start: "", end: "" }
  const end = todayInJakarta()
  return { start: addDays(end, -(PRESET_DAYS[preset] ?? 0)), end }
}

// Kustom keeps typed dates, others recompute.
export function resolveRange(
  preset: string,
  startIso: string,
  endIso: string,
): { start: string; end: string } {
  if (preset === "custom") return { start: startIso, end: endIso }
  return presetRange(preset)
}

// Reversed bounds match nothing.
export function rangeError(from: string, to: string): string | null {
  return from && to && from > to ? "Tanggal akhir tidak boleh sebelum tanggal awal." : null
}
