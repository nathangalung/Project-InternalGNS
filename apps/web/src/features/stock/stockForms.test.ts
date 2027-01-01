import { describe, expect, it } from "vitest"
import type { StockBalance } from "@/types/api"
import {
  adjustErrors,
  adjustInput,
  emptyOpeningStockForm,
  needsUnitCost,
  type OpeningStockForm,
  openingStockErrors,
  openingStockInput,
  signedQty,
  takeDefault,
  takeError,
} from "./stockForms"

const balance = { itemId: 5, unitId: 2, qty: "10.000", unitCode: "PCS" } as StockBalance

const opening: OpeningStockForm = {
  itemId: 5,
  itemName: "Tali",
  unitId: 2,
  qty: "3",
  unitCost: "1500",
  movementDate: "2026-12-01",
}

describe("opening stock form", () => {
  it("starts blank on today", () => {
    expect(emptyOpeningStockForm("2026-12-24")).toEqual({
      itemId: null,
      itemName: "",
      unitId: null,
      qty: "",
      unitCost: "",
      movementDate: "2026-12-24",
    })
  })

  it("passes a full form and sends it", () => {
    expect(openingStockErrors(opening)).toEqual({})
    expect(openingStockInput(opening)).toEqual({
      itemId: 5,
      unitId: 2,
      qty: "3",
      unitCost: "1500",
      movementDate: "2026-12-01",
    })
    expect(openingStockInput({ ...opening, movementDate: "" })).not.toHaveProperty("movementDate")
  })

  it("names what is missing", () => {
    expect(
      openingStockErrors({
        ...emptyOpeningStockForm(""),
        qty: "0",
        unitCost: "x",
        movementDate: "1/12",
      }),
    ).toEqual({
      item: "Pilih produk.",
      unit: "Pilih satuan.",
      qty: "Jumlah harus lebih dari 0.",
      unitCost: "Harga per satuan harus berupa angka 0 atau lebih.",
      movementDate: "Tanggal tidak valid.",
    })
  })
})

describe("stock adjustment form", () => {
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

describe("stock take form", () => {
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
