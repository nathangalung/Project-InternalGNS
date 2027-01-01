import { monthRange, yearRange } from "@/lib/chart"
import { addDays, yearInJakarta } from "@/lib/date-range"
import { formatNumber, PENDING_FIGURE } from "@/lib/format"
import { compact, positiveInt, type RawSearch } from "@/lib/list-search"
import type { DashboardStatusCount } from "@/types/api"

export type DashboardFilterValues = {
  year: number
  month: number | null // Month from 0, null is whole year
}

export const EARLIEST_YEAR = 2024

export const MONTH_LABELS = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
]

// "2026", or "Maret 2026".
export function periodLabel(year: number, month: number | null): string {
  return month === null ? String(year) : `${MONTH_LABELS[month]} ${year}`
}

// The year or month before.
export function periodBefore(year: number, month: number | null) {
  if (month === null) return { year: year - 1, month }
  return month === 0 ? { year: year - 1, month: 11 } : { year, month: month - 1 }
}

// Absent is this year.
export type DashboardSearch = { year?: number | "all"; month?: number }

// Null is all time.
export function readPeriod(raw: RawSearch): DashboardFilterValues | null {
  if (raw.year === "all") return null
  const thisYear = yearInJakarta()
  const year = positiveInt(raw.year, thisYear) ?? thisYear
  const month = positiveInt(raw.month, 12)
  return { year: year < EARLIEST_YEAR ? thisYear : year, month: month ? month - 1 : null }
}

export function writePeriod(f: DashboardFilterValues | null): DashboardSearch {
  if (!f) return { year: "all" }
  return compact({
    year: f.year === yearInJakarta() ? undefined : f.year,
    month: f.month === null ? undefined : f.month + 1,
  })
}

export const validateDashboardSearch = (raw: RawSearch) => writePeriod(readPeriod(raw))

// Days from `from` until before `to`.
export type Period = { from: string; to: string }

// Same days, a year or month earlier.
export function previousSpan({ year, month }: DashboardFilterValues, today: string): Period | null {
  const now = month === null ? yearRange(year) : monthRange(year, month)
  const p = periodBefore(year, month)
  const last = p.month === null ? yearRange(p.year) : monthRange(p.year, p.month)
  if (today < now.from) return null
  if (today >= now.to) return last
  const elapsed = (Date.parse(today) - Date.parse(now.from)) / 86_400_000 + 1
  const cut = addDays(last.from, elapsed)
  return cut > last.to ? last : { from: last.from, to: cut }
}

// "Naik 12% dari 100" beside the span before.
export function changeText(
  now: number,
  before: number,
  show: (n: number) => string,
): string | undefined {
  if (now === before) return "Sama dengan sebelumnya"
  // Nothing earlier to compare with.
  if (before === 0) return undefined
  const pct = Math.round((Math.abs(now - before) / Math.abs(before)) * 100)
  // No sane percent off a loss.
  if (before < 0 || pct > 999) return `Sebelumnya ${show(before)}`
  const word = now > before ? "Naik" : "Turun"
  const size = pct === 0 ? "kurang dari 1" : formatNumber(pct)
  return `${word} ${size}% dari ${show(before)}`
}

// Accepted share of answered or waiting.
export function approval(statuses: DashboardStatusCount[]): { rate: string; note?: string } {
  const of = (status: string) => statuses.find((s) => s.status === status)?.count ?? 0
  const accepted = of("accepted")
  const reached = accepted + of("sent") + of("rejected")
  if (reached === 0) return { rate: PENDING_FIGURE }
  return {
    rate: `${Math.round((accepted / reached) * 100)}%`,
    note: `${formatNumber(accepted)} dari ${formatNumber(reached)} yang dikirim ke klien`,
  }
}
