import { todayInJakarta } from "@/lib/date-range"
import { compact, knownValue, type RawSearch } from "@/lib/list-search"
import { seesSelling } from "@/lib/rbac"
import type { Role } from "@/types/api"
import { type DayRange, readRange, writeRange } from "./period"

export const MEASURES = ["value", "profit", "po", "quotation"] as const
export type Measure = (typeof MEASURES)[number]

export type DashboardSearch = Partial<DayRange>
export type RankingSearch = DashboardSearch & { sort?: Measure }

export function validateDashboardSearch(raw: RawSearch): DashboardSearch {
  const today = todayInJakarta()
  return writeRange(readRange(raw, today), today)
}

export function validateRankingSearch(raw: RawSearch): RankingSearch {
  return compact({ ...validateDashboardSearch(raw), sort: knownValue(raw.sort, MEASURES) })
}

// Input staff rank by counts.
export function measuresFor(role: Role | undefined): Measure[] {
  return seesSelling(role) ? [...MEASURES] : ["po", "quotation"]
}
