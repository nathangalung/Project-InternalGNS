import { describe, expect, it } from "vitest"
import type { PoMonitorRow, PurchaseRow } from "@/types/api"
import { poProgressParams } from "./list-search"
import {
  canReorder,
  missingReceipt,
  movedText,
  moveError,
  needsReceipt,
  poRowCounts,
  purchaseView,
  receivedText,
  searchPoRows,
} from "./purchaseStatus"

describe("stock messages", () => {
  const at = (stockQty: string, kind = "goods") =>
    ({ lines: [{ stockQty, kind, unitCode: "PCS", itemName: "Tali" }] }) as PurchaseRow

  it("names goods that became stock", () => {
    expect(receivedText(at("0"))).toBe("Barang diterima.")
    expect(receivedText({} as PurchaseRow)).toBe("Barang diterima.")
    // A service never enters stock.
    expect(receivedText(at("2", "service"))).toBe("Barang diterima.")
    expect(receivedText(at("1450.5"))).toBe("Barang diterima. Masuk stok: 1.450,5 PCS Tali.")
  })

  it("says when moved goods arrive", () => {
    expect(movedText("received")).toBe("Barang dipindahkan ke stok.")
    expect(movedText("shipped")).toBe("Barang dialihkan ke stok, masuk saat barang diterima.")
    expect(movedText("ordered")).toBe("Barang dialihkan ke stok, masuk saat barang diterima.")
  })
})

describe("receipt file", () => {
  it("is missing until uploaded, never on a cancelled purchase", () => {
    expect(missingReceipt({ status: "ordered" })).toBe(true)
    expect(missingReceipt({ status: "ordered", receiptObjectKey: "a.pdf" })).toBe(false)
    expect(missingReceipt({ status: "cancelled" })).toBe(false)
    const filed = { status: "ordered", receiptObjectKey: "a.pdf" } as const
    expect(needsReceipt(filed)).toBe(true)
    expect(needsReceipt({ ...filed, receiptNo: "N-1" })).toBe(false)
    expect(needsReceipt({ status: "ordered", receiptNo: "N-1" })).toBe(true)
  })
})

describe("rows of a single PO", () => {
  const row = (over: Partial<PoMonitorRow>) =>
    ({
      itemName: "Tali Tambang",
      status: "open",
      statusLabel: "Belum Dipesan",
      ...over,
    }) as PoMonitorRow
  const rows = [
    row({ itemCode: "210101", internalNote: "Cari warna biru" }),
    row({
      itemName: "Cat Merah",
      vendorName: "Toko Jaya",
      status: "late",
      statusLabel: "Terlambat",
    }),
    row({ itemName: "Baut", purchaseNo: "PB-00007/GNS/XII/2026", vendorName: "Toko Jaya" }),
  ]

  it.each([
    ["", 3],
    ["tali", 1],
    ["210101", 1],
    ["jaya", 2],
    ["cat jaya", 1],
    ["pb-00007", 1],
    ["biru", 1],
    ["paku", 0],
  ])("finds %j", (q, n) => {
    expect(searchPoRows(rows, q)).toHaveLength(n)
  })

  it("counts only the statuses present, in work order", () => {
    expect(poRowCounts(rows)).toEqual([
      { status: "open", label: "Belum Dipesan", count: 2 },
      { status: "late", label: "Terlambat", count: 1 },
    ])
  })
})

describe("move to stock", () => {
  it.each([
    ["5", null],
    ["10", null],
    ["0", "Jumlah harus lebih dari 0."],
    ["", "Jumlah harus lebih dari 0."],
    ["11", "Paling banyak 10 sesuai bagian PO."],
  ])("qty %s", (qty, msg) => {
    expect(moveError(qty, "10.000")).toBe(msg)
  })
})

describe("purchase status", () => {
  it("shows a late purchase as late", () => {
    expect(purchaseView({ status: "shipped", late: true })).toBe("late")
    expect(purchaseView({ status: "shipped", late: false })).toBe("shipped")
  })

  it.each([
    ["ordered", true, true],
    ["ordered", false, false],
    ["received", false, false],
    ["cancelled", false, true],
  ] as const)("%s, late %s can reorder %s", (status, late, want) => {
    expect(canReorder({ status, late })).toBe(want)
  })

  it("asks the API for late separately", () => {
    const page = { limit: 10, offset: 0 }
    expect(poProgressParams("a", "late", null, page)).toEqual({ q: "a", late: 1, ...page })
    expect(poProgressParams("", "need", { key: "done", dir: "desc" }, page)).toEqual({
      state: "need",
      sortBy: "done",
      sortDir: "desc",
      ...page,
    })
    expect(poProgressParams("", null, null, page)).toEqual(page)
  })
})
