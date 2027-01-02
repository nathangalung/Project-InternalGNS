// Business timezone, pinned DB session.
export const JAKARTA_TZ = "Asia/Jakarta"

// Today in Jakarta, as YYYY-MM-DD.
export function todayInJakarta(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: JAKARTA_TZ }).format(new Date())
}

// Calendar day plus n days.
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

// Reversed bounds match nothing.
export function rangeError(from: string, to: string): string | null {
  return from && to && from > to ? "Tanggal akhir tidak boleh sebelum tanggal awal." : null
}
