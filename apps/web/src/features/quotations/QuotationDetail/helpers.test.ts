import { describe, expect, it } from "vitest"
import type { ProductRow } from "@/features/quotations/types"
import {
  discountLabel,
  lineUnitProfit,
  netUnitProfit,
  offerDiffers,
  totalLineProfit,
} from "./helpers"

function row(qty: number, sell: number, cost: number): ProductRow {
  return { kode: "", nama: "x", qty, satuan: "PCS", hargaSatuan: sell, profitSatuan: sell - cost }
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

describe("discountLabel", () => {
  it.each<[string, number | undefined, string]>([
    ["whole percent", 5, "Diskon Produk 5%"],
    ["decimal comma", 2.5, "Diskon Produk 2,5%"],
    ["no percent known", 0, "Diskon Produk"],
    ["percent omitted", undefined, "Diskon Produk"],
  ])("%s", (_name, pct, want) => {
    expect(discountLabel(pct)).toBe(want)
  })
})

describe("offerDiffers", () => {
  const base: ProductRow = {
    kode: "790268",
    nama: "LAMPU LED",
    qty: 1,
    satuan: "PCS",
    hargaSatuan: 1,
    profitSatuan: 0,
  }
  it.each([
    {
      name: "same code and name",
      over: { requestedKode: "790268", requestedNama: "LAMPU LED" },
      want: false,
    },
    { name: "no request stored", over: {}, want: false },
    { name: "another name", over: { requestedNama: "LAMPU TL" }, want: true },
    { name: "another code", over: { requestedKode: "790269" }, want: true },
    {
      name: "a request without a code differs on name only",
      over: { requestedNama: "LAMPU LED" },
      want: false,
    },
  ])("$name", ({ over, want }) => {
    expect(offerDiffers({ ...base, ...over })).toBe(want)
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
