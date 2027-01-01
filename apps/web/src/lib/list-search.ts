import { type DatePreset, presetRange } from "@/lib/date-range"
import type { StatusFilterValue } from "@/lib/filter-options"
import { PAGE_SIZE_OPTIONS } from "@/lib/pagination"

// List state lives in search params.

// Search params as the router parsed them.
export type RawSearch = Record<string, unknown>

type SortDir = "asc" | "desc"
export type ListSort<K extends string> = { key: K; dir: SortDir }

// Params every list shares.
export type ListSearch<K extends string = never> = {
  q?: string
  page?: number
  per?: number
  sort?: K
  dir?: SortDir
}

// A list's state.
export type ListState<F, K extends string = never> = {
  // Trimmed search term
  q: string
  page: number
  per: number
  filters: F
  sort: ListSort<K> | null
}

// How a list reads and writes filters.
export type ListSchema<F, K extends string = never, S extends object = object> = {
  filters: F
  // False when the list has no search
  searchable?: boolean
  sortKeys?: readonly K[]
  // Sort with nothing picked
  sort?: ListSort<K> | null
  readFilters: (raw: RawSearch) => F
  writeFilters: (filters: F) => S
}

// Active or inactive records.
export function activeStatus(v: unknown): StatusFilterValue {
  return knownValue(v, ACTIVE_STATUSES) ?? "all"
}

const DEFAULT_PER_PAGE = 10
const MAX_PAGE = 10_000
const SORT_DIRS: readonly SortDir[] = ["asc", "desc"]
const ACTIVE_STATUSES: readonly StatusFilterValue[] = ["active", "inactive"]
const DATE_PRESETS: readonly DatePreset[] = [
  "all",
  "today",
  "last-7-days",
  "last-30-days",
  "custom",
]

// Router may parse `?q=2026` as number.
export function trimmed(v: unknown): string | undefined {
  let s: string | undefined
  if (typeof v === "string") s = v.trim()
  else if (typeof v === "number" && Number.isFinite(v)) s = String(v)
  return s ? s : undefined
}

// Whole number from 1 to max.
export function positiveInt(v: unknown, max = MAX_PAGE): number | undefined {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v
  return typeof n === "number" && Number.isInteger(n) && n > 0 && n <= max ? n : undefined
}

// An allowed value.
export function knownValue<T extends string>(v: unknown, allowed: readonly T[]): T | undefined {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : undefined
}

// Allowed values, unknown and repeats dropped.
export function csvOf<T extends string>(v: unknown, allowed: readonly T[]): T[] {
  const parts: unknown[] = Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : []
  const out: T[] = []
  for (const part of parts) {
    const value = knownValue(typeof part === "string" ? part.trim() : part, allowed)
    if (value && !out.includes(value)) out.push(value)
  }
  return out
}

// A real YYYY-MM-DD day.
export function isoDay(v: unknown): string | undefined {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : undefined
}

// Whole rupiah bound, 0 means none.
export function amount(v: unknown): string | undefined {
  const whole = trimmed(v)?.split(",")[0]
  const digits = whole?.replace(/\D/g, "").replace(/^0+/, "")
  return digits ? digits : undefined
}

// Typed totals, dots group thousands.
export function totalError(min: string, max: string): string | null {
  const [low, high] = [amount(min), amount(max)]
  return low && high && Number(low) > Number(high)
    ? "Total minimum tidak boleh lebih dari total maksimum."
    : null
}

// Object without undefined keys.
export function compact<T extends object>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T
}

export type DateRange = { preset: DatePreset; start: string; end: string }

// Kustom needs valid days, else semua.
export function readRange(preset: unknown, from: unknown, to: unknown): DateRange {
  const p = knownValue(preset, DATE_PRESETS) ?? "all"
  if (p === "custom") {
    const start = isoDay(from) ?? ""
    const end = isoDay(to) ?? ""
    if (start || end) return { preset: p, start, end }
  } else if (p !== "all") {
    return { preset: p, ...presetRange(p) }
  }
  return { preset: "all", ...presetRange("last-30-days") }
}

// Only kustom keeps its days.
export function writeRange(range: DateRange): { preset?: DatePreset; from?: string; to?: string } {
  if (range.preset === "all") return {}
  if (range.preset !== "custom") return { preset: range.preset }
  const from = isoDay(range.start)
  const to = isoDay(range.end)
  return from || to ? compact({ preset: range.preset, from, to }) : {}
}

// List state from a search.
export function readList<F, K extends string, S extends object>(
  schema: ListSchema<F, K, S>,
  raw: RawSearch,
): ListState<F, K> {
  const key = schema.sortKeys ? knownValue(raw.sort, schema.sortKeys) : undefined
  const per = positiveInt(raw.per)
  return {
    q: (schema.searchable !== false && trimmed(raw.q)) || "",
    page: positiveInt(raw.page) ?? 1,
    per: per !== undefined && PAGE_SIZE_OPTIONS.includes(per) ? per : DEFAULT_PER_PAGE,
    filters: schema.readFilters(raw),
    sort: key ? { key, dir: knownValue(raw.dir, SORT_DIRS) ?? "asc" } : (schema.sort ?? null),
  }
}

function sameSort<K extends string>(a: ListSort<K> | null, b: ListSort<K> | null): boolean {
  return a?.key === b?.key && a?.dir === b?.dir
}

// Search from list state.
export function writeList<F, K extends string, S extends object>(
  schema: ListSchema<F, K, S>,
  state: ListState<F, K>,
): ListSearch<K> & S {
  const sort = state.sort && !sameSort(state.sort, schema.sort ?? null) ? state.sort : undefined
  const page = Math.min(state.page, MAX_PAGE)
  return compact({
    ...schema.writeFilters(state.filters),
    q: state.q.trim() || undefined,
    sort: sort?.key,
    dir: sort?.dir,
    page: page > 1 ? page : undefined,
    per: state.per !== DEFAULT_PER_PAGE ? state.per : undefined,
  })
}

// Sparse search, defaults left out.
export function listSearchValidator<F, K extends string, S extends object>(
  schema: ListSchema<F, K, S>,
): (raw: RawSearch) => ListSearch<K> & S {
  return (raw) => writeList(schema, readList(schema, raw))
}
