import { toNum } from "@/lib/format"
import type { ListSort } from "@/lib/list-search"
import type { TaxDocumentRow, TaxKind } from "@/types/api"
import type { TaxSort } from "./list-search"

const KIND_ORDER: readonly TaxKind[] = ["output", "input", "input_return", "withheld"]

// The number's year leads its count.
function byYear(no: string): string {
  return `${/\/(\d{4})(?: Rev\.\d+)?$/.exec(no)?.[1] ?? ""} ${no}`
}

const VALUE: Record<TaxSort, (d: TaxDocumentRow) => string | number | undefined> = {
  kind: (d) => KIND_ORDER.indexOf(d.kind),
  date: (d) => d.date,
  no: (d) => byYear(d.documentNo),
  taxNo: (d) => d.taxDocumentNo || undefined,
  party: (d) => d.party,
  base: (d) => toNum(d.base),
  amount: (d) => toNum(d.amount),
}

// A missing value stays last.
export function sortTaxRows(
  rows: TaxDocumentRow[],
  sort: ListSort<TaxSort> | null,
): TaxDocumentRow[] {
  if (!sort) return rows
  const value = VALUE[sort.key]
  const sign = sort.dir === "asc" ? 1 : -1
  return [...rows].sort((a, b) => {
    const [x, y] = [value(a), value(b)]
    if (x === undefined || y === undefined) return Number(x === undefined) - Number(y === undefined)
    if (typeof x === "number" && typeof y === "number") return sign * (x - y)
    return sign * String(x).localeCompare(String(y), "id", { numeric: true })
  })
}
