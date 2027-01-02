import {
  compact,
  isoDay,
  knownValue,
  type ListSchema,
  listSearchValidator,
  type RawSearch,
} from "@/lib/list-search"
import type { BillState } from "@/types/api"
import type { BillSort } from "./api"

// Open is anything not settled.
export type BillStateFilter = "open" | "all" | BillState

export type BillFilterValues = { state: BillStateFilter; late: boolean }

export type BillFilterSearch = { state?: BillStateFilter; late?: 1 }

const STATES: readonly BillStateFilter[] = ["open", "all", "unpaid", "partial", "paid", "over"]

function readBillFilters(raw: RawSearch): BillFilterValues {
  return { state: knownValue(raw.state, STATES) ?? "open", late: String(raw.late) === "1" }
}

export const BILL_FILTERS = readBillFilters({})

// Oldest due date first.
export const billListSchema: ListSchema<BillFilterValues, BillSort, BillFilterSearch> = {
  filters: BILL_FILTERS,
  sortKeys: ["no", "party", "date", "due", "total", "amount", "state"],
  sort: { key: "due", dir: "asc" },
  readFilters: readBillFilters,
  writeFilters: (f) =>
    compact({ state: f.state === "open" ? undefined : f.state, late: f.late ? 1 : undefined }),
}

export const validateBillSearch = listSearchValidator(billListSchema)

export type TaxSort = "kind" | "date" | "no" | "taxNo" | "party" | "base" | "amount"

export const TAX_SORTS: readonly TaxSort[] = [
  "kind",
  "date",
  "no",
  "taxNo",
  "party",
  "base",
  "amount",
]

export type TaxSearch = { from?: string; to?: string; sort?: TaxSort; dir?: "asc" | "desc" }

// Rekap Pajak, absent is this month.
export function validateTaxSearch(raw: RawSearch): TaxSearch {
  const sort = knownValue(raw.sort, TAX_SORTS)
  return compact({
    from: isoDay(raw.from),
    to: isoDay(raw.to),
    sort,
    dir: sort && (knownValue(raw.dir, ["asc", "desc"] as const) ?? "asc"),
  })
}

// First and last day of a month.
export function currentMonthRange(today: string): { from: string; to: string } {
  const [y, m] = today.split("-").map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const month = today.slice(0, 7)
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` }
}
