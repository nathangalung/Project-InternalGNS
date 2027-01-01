import { describe, expect, it } from "vitest"
import type { ProductRow } from "@/features/quotations/types"
import { lineUnitProfit, netUnitProfit, totalLineProfit } from "./lineProfit"

function row(qty: number, sell: number, cost: number): ProductRow {
  return { impaCode: "", name: "x", qty, unit: "PCS", unitPrice: sell, unitProfit: sell - cost }
}

describe("line profit", () => {
  it("takes the discount off the selling price", () => {
    expect(netUnitProfit(1000, 600, 10)).toBe(300)
  })

  it("keeps the margin with no discount", () => {
    expect(netUnitProfit(10, 4, 0)).toBe(6)
  })

  it("sums the lines to the sen", () => {
    expect(totalLineProfit([row(2, 100, 60), row(3, 0.1, 0)])).toBe(80.3)
  })
})

describe("lineUnitProfit", () => {
  it("reads the stored net in nominal mode", () => {
    expect(lineUnitProfit(1000, 600, 0, { subtotal: 1950, qty: 2 })).toBe(375)
  })

  it.each([
    ["percent mode", undefined],
    ["a qty 0 line", { subtotal: 0, qty: 0 }],
  ])("falls back to the percent for %s", (_, nominalNet) => {
    expect(lineUnitProfit(1000, 600, 10, nominalNet)).toBe(300)
  })
})
