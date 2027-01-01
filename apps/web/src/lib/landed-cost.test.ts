import { describe, expect, it } from "vitest"
import { landedUnitCost, lineTotal, spreadShipping } from "./landed-cost"

type LandedLine = { qty: string; unitPrice: string }
type LandedExpect = { lineTotal: string; shippingShare: string; landedUnitCost: string }
type LandedCase = {
  name: string
  shippingCost: string
  lines: LandedLine[]
  expect?: LandedExpect[]
  error?: "goods_zero"
}

// The API's landed cost table.
const tables = import.meta.glob<{ cases: LandedCase[] }>(
  "../../../api/internal/purchases/testdata/landed_cost.json",
  { eager: true, import: "default" },
)
const table = Object.values(tables)[0]

describe("shared landed cost table", () => {
  it("is found", () => {
    expect(Object.keys(tables)).toHaveLength(1)
    expect(table.cases.length).toBeGreaterThan(0)
  })

  it.each(table.cases)("$name", (c) => {
    const totals = c.lines.map((l) => lineTotal(l.qty, l.unitPrice))
    const shares = spreadShipping(c.shippingCost, totals)
    if (c.error) {
      expect(shares).toBeNull()
      return
    }
    expect(shares).not.toBeNull()
    const got = c.lines.map((l, i) => {
      const share = shares?.[i] ?? ""
      return {
        lineTotal: totals[i],
        shippingShare: share,
        landedUnitCost: landedUnitCost(totals[i], share, l.qty),
      }
    })
    expect(got).toEqual(
      c.expect?.map(({ lineTotal, shippingShare, landedUnitCost }) => ({
        lineTotal,
        shippingShare,
        landedUnitCost,
      })),
    )
  })
})

describe("landed cost of blank, half-sen and qty 0 input", () => {
  it("reads blank and malformed input as 0", () => {
    expect(lineTotal("", "1000")).toBe("0.00")
    expect(lineTotal("2", "abc")).toBe("0.00")
    expect(spreadShipping("", ["0.00"])).toEqual(["0.00"])
    expect(spreadShipping("0", [])).toEqual([])
  })

  it("rounds half away from 0", () => {
    expect(lineTotal("0.5", "0.01")).toBe("0.01")
    expect(lineTotal("3", "0.005")).toBe("0.02")
  })

  it("costs nothing without a qty", () => {
    expect(landedUnitCost("100.00", "0.00", "0")).toBe("0.00")
  })
})

describe("largest remainder order", () => {
  it.each<[string, string[], string[]]>([
    ["0.10", ["0.03", "0.03", "0.01"], ["0.04", "0.04", "0.02"]],
    ["0.03", ["0.01", "0.03", "0.01", "0.03"], ["0.01", "0.01", "0.00", "0.01"]],
    ["0.04", ["0.01", "0.03", "0.01", "0.03"], ["0.00", "0.02", "0.00", "0.02"]],
    ["0.02", ["0.03", "0.01", "0.03", "0.01"], ["0.01", "0.00", "0.01", "0.00"]],
  ])("%s over %j", (total, weights, shares) => {
    expect(spreadShipping(total, weights)).toEqual(shares)
    expect(lineTotal(".5", "2")).toBe("1.00")
  })
})
