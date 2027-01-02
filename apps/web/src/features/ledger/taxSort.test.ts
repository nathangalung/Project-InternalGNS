import { describe, expect, it } from "vitest"
import type { TaxDocumentRow } from "@/types/api"
import { TAX_SORTS, validateTaxSearch } from "./list-search"
import { sortTaxRows } from "./taxSort"

const doc = (d: Partial<TaxDocumentRow>): TaxDocumentRow => ({
  kind: "output",
  date: "2026-10-01",
  documentNo: "INV-00001/GNS/X/2026",
  party: "PT Uji",
  base: "0",
  amount: "0",
  ...d,
})

const a = doc({
  kind: "withheld",
  date: "2026-10-09",
  documentNo: "INV-00002/GNS/I/2027",
  party: "PT Alfa",
  base: "1000",
  amount: "90",
})
const b = doc({
  kind: "input",
  date: "2026-10-05",
  documentNo: "INV-00100/GNS/X/2026",
  taxDocumentNo: "10",
  party: "PT Cakra",
  base: "200",
  amount: "-5",
})
const c = doc({
  date: "2026-10-07",
  documentNo: "INV-00100/GNS/X/2026 Rev.1",
  taxDocumentNo: "9",
  party: "PT Bima",
  base: "30",
  amount: "1000",
})
const rows = [a, b, c]

describe("sortTaxRows", () => {
  it("keeps the API order until a column is picked", () => {
    expect(sortTaxRows(rows, null)).toBe(rows)
  })

  it.each([
    ["kind", [c, b, a]],
    ["date", [b, c, a]],
    ["no", [b, c, a]],
    ["party", [a, c, b]],
    ["base", [c, b, a]],
    ["amount", [b, a, c]],
  ] as const)("sorts by %s both ways", (key, want) => {
    expect(sortTaxRows(rows, { key, dir: "asc" })).toEqual(want)
    expect(sortTaxRows(rows, { key, dir: "desc" })).toEqual([...want].reverse())
  })

  it("keeps a missing tax number last both ways", () => {
    expect(sortTaxRows(rows, { key: "taxNo", dir: "asc" })).toEqual([c, b, a])
    expect(sortTaxRows(rows, { key: "taxNo", dir: "desc" })).toEqual([b, c, a])
  })
})

describe("the sort in the URL", () => {
  it("keeps a known column and drops the rest", () => {
    for (const sort of TAX_SORTS) expect(validateTaxSearch({ sort })).toEqual({ sort, dir: "asc" })
    expect(validateTaxSearch({ sort: "date", dir: "desc" })).toEqual({ sort: "date", dir: "desc" })
    expect(validateTaxSearch({ sort: "harga", dir: "desc" })).toEqual({})
  })
})
