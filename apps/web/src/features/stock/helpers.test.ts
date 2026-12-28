import { describe, expect, it } from "vitest"
import type { StockBalance } from "@/types/api"
import {
  adjustErrors,
  adjustInput,
  emptyOpeningForm,
  needsUnitCost,
  type OpeningForm,
  openingErrors,
  openingInput,
  signedQty,
  stockParams,
  takeDefault,
  takeError,
} from "./helpers"
import { STOCK_FILTERS } from "./list-search"

const balance = { itemId: 5, unitId: 2, qty: "10.000", unitCode: "PCS" } as StockBalance

const opening: OpeningForm = {
  itemId: 5,
  itemName: "Tali",
  unitId: 2,
  qty: "3",
  unitCost: "1500",
  movementDate: "2026-12-01",
}

describe("stock params", () => {
  it("leaves defaults out and carries the rest", () => {
    expect(stockParams("", STOCK_FILTERS, null)).toEqual({})
    expect(
      stockParams(
        "tali",
        { showEmpty: true },
        { key: "qty", dir: "asc" },
        { limit: 10, offset: 0 },
      ),
    ).toEqual({ q: "tali", empty: 1, sortBy: "qty", sortDir: "asc", limit: 10, offset: 0 })
  })
})

describe("Stok Awal", () => {
  it("starts blank on today", () => {
    expect(emptyOpeningForm("2026-12-24")).toEqual({
      itemId: null,
      itemName: "",
      unitId: null,
      qty: "",
      unitCost: "",
      movementDate: "2026-12-24",
    })
  })

  it("passes a full form and sends it", () => {
    expect(openingErrors(opening)).toEqual({})
    expect(openingInput(opening)).toEqual({
      itemId: 5,
      unitId: 2,
      qty: "3",
      unitCost: "1500",
      movementDate: "2026-12-01",
    })
    expect(openingInput({ ...opening, movementDate: "" })).not.toHaveProperty("movementDate")
  })

  it("names what is missing", () => {
    expect(
      openingErrors({ ...emptyOpeningForm(""), qty: "0", unitCost: "x", movementDate: "1/12" }),
    ).toEqual({
      item: "Pilih produk.",
      unit: "Pilih satuan.",
      qty: "Jumlah harus lebih dari 0.",
      unitCost: "Harga per satuan harus berupa angka 0 atau lebih.",
      movementDate: "Tanggal tidak valid.",
    })
  })
})

describe("Sesuaikan", () => {
  it("asks a unit cost only to fill empty stock", () => {
    expect(needsUnitCost("0.000", "5")).toBe(true)
    expect(needsUnitCost("0", "0")).toBe(false)
    expect(needsUnitCost("10", "12")).toBe(false)
  })

  it("checks the count and reason", () => {
    expect(adjustErrors(balance, { countedQty: "8", reason: "Rusak", unitCost: "" })).toEqual({})
    expect(adjustErrors(balance, { countedQty: "", reason: " ", unitCost: "" })).toEqual({
      countedQty: "Jumlah fisik harus berupa angka 0 atau lebih.",
      reason: "Alasan wajib diisi.",
    })
    expect(adjustErrors(balance, { countedQty: "10", reason: "Hitung", unitCost: "" })).toEqual({
      countedQty: "Jumlah fisik sama dengan stok tercatat.",
    })
    const empty = { ...balance, qty: "0.000" }
    expect(adjustErrors(empty, { countedQty: "4", reason: "Temuan", unitCost: "" })).toEqual({
      unitCost: "Harga per satuan wajib diisi untuk stok kosong.",
    })
  })

  it("sends the count it was based on", () => {
    expect(adjustInput(balance, { countedQty: "8", reason: " Rusak ", unitCost: "100" })).toEqual({
      itemId: 5,
      unitId: 2,
      expectedQty: "10.000",
      countedQty: "8",
      reason: "Rusak",
    })
    const empty = { ...balance, qty: "0" }
    expect(
      adjustInput(empty, { countedQty: "4", reason: "Temuan", unitCost: "100" }),
    ).toMatchObject({
      unitCost: "100",
    })
  })
})

describe("Ambil dari Stok", () => {
  it("defaults to what both allow", () => {
    expect(takeDefault("40.000", "3.000")).toBe("3")
    expect(takeDefault("2.500", "30")).toBe("2.5")
  })

  it.each([
    ["3", null],
    ["0", "Jumlah harus lebih dari 0."],
    ["4", "Paling banyak 3 sesuai stok dan kebutuhan PO."],
  ])("qty %s", (qty, msg) => {
    expect(takeError(qty, "40", "3")).toBe(msg)
  })
})

describe("ledger qty", () => {
  it("signs inflows", () => {
    expect(signedQty("5.000")).toBe("+5")
    expect(signedQty("-2.500")).toBe("-2,5")
  })
})
