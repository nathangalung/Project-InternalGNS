import { describe, expect, it } from "vitest"
import type { DashboardRankingRow } from "@/types/api"
import { billRows, measureOf, rankingRows, shareText } from "./topRows"

const row = (over: Partial<DashboardRankingRow> = {}): DashboardRankingRow => ({
  id: 1,
  name: "Tali Tambat",
  unit: "ROL",
  value: "2000000",
  sharePct: 57.8,
  profit: "333000",
  poCount: 3,
  quotationCount: 8,
  previous: "1000000",
  ...over,
})

describe("rankingRows", () => {
  it.each([
    ["value", "Rp2.000.000", 2_000_000, "57,8% dari total. Naik 100% dari Rp1Jt."],
    ["profit", "Rp333.000", 333_000, "Margin 16,7%. Turun 67% dari Rp1Jt."],
    ["po", "3 PO", 3, "8 quotation. Turun 100% dari 1.000.000."],
  ] as const)("by %s", (measure, figure, size, note) => {
    expect(rankingRows([row()], measure)).toEqual([
      { id: 1, name: "Tali Tambat (ROL)", figure, size, note },
    ])
  })

  it("says when the earlier span had none", () => {
    const [r] = rankingRows([row({ unit: undefined, previous: "0" })], "quotation")
    expect(r.name).toBe("Tali Tambat")
    expect(r.note).toBe("3 PO. Belum ada di periode sebelumnya.")
  })

  it("leaves out what it cannot compare", () => {
    expect(rankingRows([row({ previous: undefined })], "po")[0].note).toBe("8 quotation.")
    expect(rankingRows([row({ value: "0", previous: undefined })], "profit")[0].note).toBe("")
  })
})

it("ranks vendors by purchase value, never profit", () => {
  expect(measureOf("vendor", "profit")).toBe("value")
  expect(measureOf("vendor", "po")).toBe("po")
  expect(measureOf("client", "profit")).toBe("profit")
})

it("adds up the share of a full top 5", () => {
  const full = Array.from({ length: 5 }, (_, i) => row({ id: i, sharePct: 10.2 }))
  expect(shareText(full, "value")).toBe("Gabungan 5 teratas 51% dari total.")
  expect(shareText(full, "po")).toBeUndefined()
  expect(shareText(full.slice(1), "value")).toBeUndefined()
})

it("says what of a bill is late", () => {
  const bill = { id: 4, name: "PT Laut", count: 2, amount: "900000", sharePct: 45.5 }
  const notes = billRows(
    [
      { ...bill, lateAmount: "300000", daysLate: 12 },
      { ...bill, lateAmount: "0", daysLate: 0 },
    ],
    "invoice",
  ).map((r) => r.note)
  expect(notes).toEqual([
    "2 invoice. 45,5% dari total. Terlambat Rp300.000, paling lama 12 hari.",
    "2 invoice. 45,5% dari total.",
  ])
})
