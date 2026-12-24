import { describe, expect, it } from "vitest"
import { unitIndex } from "@/features/units/match"
import type { PoLineCoverage } from "@/types/api"
import type { PoEditLine } from "./adapters"
import { costNotices, hasLiveCost } from "./costNotices"

const units = unitIndex([
  { id: 1, code: "PCS", isActive: true, aliases: ["PIECES"] },
  { id: 2, code: "MTR", isActive: true, aliases: [] },
])

const cov = (over: Partial<PoLineCoverage>): PoLineCoverage => ({
  poItemId: 10,
  lineNumber: 1,
  kind: "goods",
  itemId: 42,
  itemName: "Tali",
  unitCode: "PCS",
  qty: "10.00",
  billed: true,
  receivedQty: "0",
  takenQty: "0",
  orderedQty: "0",
  openQty: "10",
  actualCost: "0",
  stockQty: "0",
  sources: [],
  ...over,
})

const stored = (over: Partial<PoEditLine> = {}): PoEditLine => ({
  id: 10,
  itemId: 42,
  nama: "Tali",
  kodeImpa: "",
  requestedNama: "Tali",
  requestedKodeImpa: "",
  vendor: "",
  jumlah: 10,
  satuan: "PCS",
  hargaBeli: 0,
  hargaJual: 0,
  source: { itemName: "Tali", qty: "10.00", unitId: 1, isAvailable: true, offeredItemId: 42 },
  ...over,
})

describe("hasLiveCost", () => {
  it("counts received, ordered and taken", () => {
    expect(hasLiveCost(cov({}))).toBe(false)
    expect(hasLiveCost(cov({ receivedQty: "1" }))).toBe(true)
    expect(hasLiveCost(cov({ orderedQty: "2" }))).toBe(true)
    expect(hasLiveCost(cov({ takenQty: "0.5" }))).toBe(true)
  })
})

describe("costNotices", () => {
  it("is empty without coverage or costs", () => {
    expect(costNotices([stored()], undefined, units)).toEqual([])
    expect(costNotices([stored()], [cov({})], units)).toEqual([])
  })

  it("names a dropped line with costs", () => {
    expect(costNotices([], [cov({ orderedQty: "4" })], units)).toEqual([
      "Baris 1 Tali sudah punya pembelian atau stok yang diambil. Pindahkan ke stok dulu sebelum menghapus barisnya.",
    ])
  })

  it("never matches a new line reusing the id", () => {
    const fresh = stored({ source: undefined })
    expect(costNotices([fresh], [cov({ receivedQty: "1" })], units)).toHaveLength(1)
  })

  it("refuses a product or unit change by position", () => {
    const other = stored({ itemId: 43, touched: true })
    const unit = stored({ satuan: "MTR", touched: true })
    const alias = stored({ satuan: "pieces", touched: true })
    const blank = stored({ satuan: "", touched: true })
    const c = [cov({ takenQty: "3" })]
    const changed =
      "Produk atau satuan baris 2 tidak bisa diganti karena sudah punya pembelian atau stok yang diambil. Pindahkan ke stok dulu."
    const first = stored({ id: 5, source: undefined })
    expect(costNotices([first, other], c, units)).toEqual([changed])
    expect(costNotices([first, unit], c, units)).toEqual([changed])
    expect(costNotices([first, alias], c, units)).toEqual([])
    expect(costNotices([first, blank], c, units)).toEqual([])
  })

  it("keeps qty at or above the covered qty", () => {
    const c = [cov({ receivedQty: "6", takenQty: "2", orderedQty: "2" })]
    expect(costNotices([stored({ jumlah: 8 })], c, units)).toEqual([])
    expect(costNotices([stored({ jumlah: 7.5 })], c, units)).toEqual([
      "Jumlah baris 1 tidak boleh kurang dari yang sudah dibeli atau diambil dari stok (8 PCS).",
    ])
  })

  it("names a line without its unit", () => {
    const c = [cov({ receivedQty: "1", unitCode: undefined })]
    expect(costNotices([stored({ jumlah: 0 })], c, units)).toEqual([
      "Jumlah baris 1 tidak boleh kurang dari yang sudah dibeli atau diambil dari stok (1).",
    ])
  })
})
