import { addDays } from "@/lib/date-range"
import { formatDateShort, formatNumber, PENDING_FIGURE, toNum } from "@/lib/format"
import { compact, isoDay, type RawSearch } from "@/lib/list-search"
import type { DashboardStatusCount, DashboardTimeseriesPoint } from "@/types/api"

// First and last day, both counted.
export type DayRange = { from: string; to: string }

// Days from `from` until before `to`.
export type Period = { from: string; to: string }

// Opens on about 3 months.
const DEFAULT_DAYS = 90
const FIRST_DAY = "2000-01-01"

// Both days, in order.
export function isRange({ from, to }: DayRange): boolean {
  return isoDay(from) !== undefined && isoDay(to) !== undefined && from >= FIRST_DAY && from <= to
}

export function readRange(raw: RawSearch, today: string): DayRange {
  const range = { from: isoDay(raw.from) ?? "", to: isoDay(raw.to) ?? "" }
  return isRange(range) ? range : { from: addDays(today, -DEFAULT_DAYS), to: today }
}

// The default leaves a plain URL.
export function writeRange(range: DayRange, today: string): Partial<DayRange> {
  const plain = readRange({}, today)
  const kept = range.from !== plain.from || range.to !== plain.to
  return compact({ from: kept ? range.from : undefined, to: kept ? range.to : undefined })
}

// Days to come hold no figures.
export function toPeriod({ from, to }: DayRange, today: string): Period {
  return { from, to: addDays(from <= today && to > today ? today : to, 1) }
}

// "1 Jan 2026 sampai 31 Jan 2026".
export function periodText({ from, to }: Period): string {
  const last = addDays(to, -1)
  return from === last
    ? formatDateShort(from)
    : `${formatDateShort(from)} sampai ${formatDateShort(last)}`
}

const days = ({ from, to }: Period) => (Date.parse(to) - Date.parse(from)) / 86_400_000

const addMonths = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + n)
  return d.toISOString().slice(0, 10)
}

const monthNo = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7))

// As long, right before it.
export function previousSpan(period: Period): Period {
  const wholeMonths = period.from.endsWith("-01") && period.to.endsWith("-01")
  return {
    from: wholeMonths
      ? addMonths(period.from, monthNo(period.from) - monthNo(period.to))
      : addDays(period.from, -days(period)),
    to: period.from,
  }
}

export type ChartUnit = "Hari" | "Minggu" | "Bulan"

// Enough points, never too many.
export function chartUnit(period: Period): ChartUnit {
  const n = days(period)
  return n <= 31 ? "Hari" : n <= 200 ? "Minggu" : "Bulan"
}

// First day of every bucket.
export function buckets(period: Period, unit: ChartUnit): string[] {
  const out: string[] = []
  for (let day = period.from; day < period.to; ) {
    out.push(day)
    day =
      unit === "Bulan"
        ? addMonths(`${day.slice(0, 7)}-01`, 1)
        : addDays(day, unit === "Hari" ? 1 : 7)
  }
  return out
}

// "5 Okt", or "Okt 26" for months.
export function bucketLabel(start: string, unit: ChartUnit): string {
  const [day, month, year] = formatDateShort(start).split(" ")
  return unit === "Bulan" ? `${month} ${year.slice(2)}` : `${day} ${month}`
}

// Each bucket sums its points.
export function bucketSeries(points: DashboardTimeseriesPoint[], starts: string[]): number[] {
  const series = starts.map(() => 0)
  for (const p of points) {
    // A month point holds no day.
    const i =
      p.month.length === 7
        ? starts.findIndex((s) => s.startsWith(p.month))
        : starts.filter((s) => s <= p.month).length - 1
    if (i >= 0) series[i] += toNum(p.value)
  }
  return series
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
    note: `${formatNumber(accepted)} dari ${formatNumber(reached)}`,
  }
}
