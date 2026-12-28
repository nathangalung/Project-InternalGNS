import { describe, expect, it } from "vitest"
import {
  coveredNote,
  estimatedMargin,
  marginText,
  profitBadge,
  profitLabel,
  profitParams,
} from "./helpers"
import { PROFIT_FILTERS } from "./list-search"

describe("profit helpers", () => {
  it("labels and notes coverage", () => {
    expect(profitLabel(true)).toBe("Aktual")
    expect(profitLabel(false)).toBe("Estimasi")
    expect(profitBadge(true)).toEqual({ bg: "#DCFCE7", color: "#166534" })
    expect(profitBadge(false)).toEqual({ bg: "#FEF3C7", color: "#92400E" })
    expect(coveredNote(2, 3)).toBe("2 dari 3 barang sudah lengkap tercatat.")
    expect(coveredNote(0, 0)).toBe("PO ini tidak punya barang yang perlu dibeli.")
  })

  it("derives the planned margin", () => {
    expect(estimatedMargin({ salesValue: "200000", estimatedProfit: "50000" })).toBe(25)
    expect(estimatedMargin({ salesValue: "300", estimatedProfit: "100" })).toBe(33.33)
    // Postgres ROUND rounds half away
    expect(estimatedMargin({ salesValue: "800", estimatedProfit: "-1" })).toBe(-0.13)
    expect(estimatedMargin({ salesValue: "800", estimatedProfit: "1" })).toBe(0.13)
    expect(estimatedMargin({ salesValue: "1000000", estimatedProfit: "-1" })).toBe(0)
    expect(estimatedMargin({ salesValue: "0", estimatedProfit: "-10" })).toBeUndefined()
    // Exact halves, as ROUND gives
    expect(estimatedMargin({ salesValue: "52739800.00", estimatedProfit: "45954824.73" })).toBe(
      87.14,
    )
    expect(estimatedMargin({ salesValue: "14883600.00", estimatedProfit: "-4961448.06" })).toBe(
      -33.34,
    )
  })

  it("prints a margin or a dash", () => {
    expect(marginText("25.50")).toBe("25,5%")
    expect(marginText(-3)).toBe("-3%")
    expect(marginText(undefined)).toBe("-")
  })

  it("maps list state to API params", () => {
    expect(profitParams(PROFIT_FILTERS, null)).toEqual({})
    expect(
      profitParams(
        { dateFrom: "2026-01-01", dateTo: "2026-02-01", clientId: 4, label: "estimate" },
        { key: "profit", dir: "desc" },
        { limit: 15, offset: 30 },
      ),
    ).toEqual({
      dateFrom: "2026-01-01",
      dateTo: "2026-02-01",
      clientId: 4,
      label: "estimate",
      sortBy: "profit",
      sortDir: "desc",
      limit: 15,
      offset: 30,
    })
  })
})
