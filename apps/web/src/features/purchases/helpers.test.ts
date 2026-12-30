import { describe, expect, it } from "vitest"
import { ApiError } from "@/lib/api-client"
import { problem } from "@/test/problem"
import type { PoMonitorRow, PurchaseNeedRow, PurchaseRow } from "@/types/api"
import {
  canBuyAgain,
  emptyLine,
  emptyPurchaseForm,
  formAgain,
  formFromNeeds,
  formFromPurchase,
  groupNeeds,
  hasErrors,
  isReadyGroup,
  missingNota,
  movedText,
  moveError,
  needLabel,
  needParts,
  orderedElsewhere,
  orderParams,
  type PurchaseForm,
  poLabel,
  poRowCounts,
  preview,
  purchaseErrors,
  purchaseInput,
  purchaseParams,
  purchaseView,
  qtyFromStored,
  qtyShown,
  qtyTyped,
  receivedText,
  relinkItem,
  relinkUnit,
  searchPoRows,
  serverErrors,
  untukOptions,
  zeroPriced,
} from "./helpers"
import { PURCHASE_FILTERS } from "./list-search"

const need: PurchaseNeedRow = {
  poItemId: 31,
  poId: 9,
  quotationId: 70,
  poNumber: "PO-KLIEN-1",
  clientName: "PT Samudra",
  lineNumber: 1,
  itemId: 5,
  itemName: "Tali Tambat",
  itemCode: "190105",
  unitId: 2,
  unitCode: "PCS",
  qty: "50.000",
  coveredQty: "0.000",
  orderedQty: "10.000",
  needQty: "40.000",
  stockQty: "3.000",
  vendorId: 4,
  vendorName: "Toko Baut",
  unitCost: "11000.00",
}

function filled(over: Partial<PurchaseForm> = {}): PurchaseForm {
  return {
    vendorId: 4,
    vendorName: "Toko Baut",
    purchaseDate: "2026-12-01",
    expectedDate: "",
    receiptNo: " NT-1 ",
    shippingCost: "1000",
    ppnAmount: "",
    notes: " ",
    lines: [
      {
        key: "a",
        itemId: 5,
        itemName: "Tali",
        unitId: 2,
        qty: "2.5",
        unitPrice: "1000.1",
        poItemId: 31,
      },
      {
        ...emptyLine("b"),
        itemId: 6,
        itemName: "Baut",
        unitId: 2,
        qty: "1",
        unitPrice: "500",
      },
    ],
    ...over,
  }
}

describe("list params", () => {
  it("leaves defaults out", () => {
    expect(purchaseParams("", PURCHASE_FILTERS, null)).toEqual({})
  })

  it("carries every filter, sort and page", () => {
    expect(
      purchaseParams(
        "PB",
        {
          statuses: ["ordered", "received"],
          vendorId: 3,
          dateFrom: "2026-12-01",
          dateTo: "2026-12-31",
          noFile: true,
        },
        { key: "total", dir: "asc" },
        { limit: 10, offset: 20 },
      ),
    ).toEqual({
      q: "PB",
      status: "ordered,received",
      vendorId: 3,
      dateFrom: "2026-12-01",
      dateTo: "2026-12-31",
      noReceipt: 1,
      sortBy: "total",
      sortDir: "asc",
      limit: 10,
      offset: 20,
    })
  })
})

describe("qty text", () => {
  it.each([
    ["12", "12"],
    ["2,5", "2.5"],
    ["1.050", "1050"],
    ["1.000,5", "1000.5"],
    ["1250.5", "1250.5"],
    ["1,2345", "1.23"],
    ["0012", "12"],
    [",5", "0.5"],
    ["a1b", "1"],
    ["1,2,3", "1.23"],
  ])("types %s as %s", (raw, value) => {
    expect(qtyTyped(raw)).toBe(value)
  })

  it("shows a comma and reads stored decimals", () => {
    expect(qtyShown("2.5")).toBe("2,5")
    expect(qtyShown("1450")).toBe("1.450")
    expect(qtyFromStored("10.000")).toBe("10")
    expect(qtyFromStored("2.500")).toBe("2.5")
    expect(qtyFromStored(undefined)).toBe("")
  })
})

describe("form from records", () => {
  it("starts blank on today", () => {
    expect(emptyPurchaseForm("2026-12-24")).toEqual({
      vendorId: null,
      vendorName: "",
      purchaseDate: "2026-12-24",
      expectedDate: "",
      receiptNo: "",
      shippingCost: "0",
      ppnAmount: "",
      notes: "",
      lines: [emptyLine("baris-1")],
    })
  })

  it("prefills needs with the latest vendor and price", () => {
    const form = formFromNeeds(
      [need, { ...need, poItemId: 32, vendorId: undefined, unitCost: undefined }],
      "2026-12-24",
    )
    expect(form.vendorId).toBe(4)
    expect(form.vendorName).toBe("Toko Baut")
    expect(form.lines).toEqual([
      {
        key: "need-31",
        itemId: 5,
        itemName: "Tali Tambat",
        itemCode: "190105",
        unitId: 2,
        qty: "40",
        unitPrice: "11000",
        poItemId: 31,
        poLabel: "PO-KLIEN-1 No. 1, PT Samudra",
        priceHint: undefined,
      },
      expect.objectContaining({ key: "need-32", unitPrice: "", poItemId: 32 }),
    ])
    const mixed = formFromNeeds([need, { ...need, poItemId: 33, vendorId: 8 }], "2026-12-24")
    expect(mixed.lines.map((l) => l.unitPrice)).toEqual(["11000", ""])
    expect(mixed.lines[1].priceHint).toBe("Vendor terakhirnya Toko Baut. Isi harga vendor ini.")
    expect(formFromNeeds([], "2026-12-24")).toEqual(emptyPurchaseForm("2026-12-24"))
    expect(formFromNeeds([{ ...need, vendorId: undefined }], "2026-12-24")).toMatchObject({
      vendorId: null,
      vendorName: "",
    })
  })

  it("prefills ordered lines only when nothing else is open", () => {
    const ordered = { ...need, poItemId: 40, orderedQty: "50.000", needQty: "0.000" }
    const both = formFromNeeds([ordered, need], "2026-12-24")
    expect(both.lines.map((l) => l.poItemId)).toEqual([31])
    const all = formFromNeeds([ordered], "2026-12-24")
    expect(all.lines).toEqual([
      expect.objectContaining({
        poItemId: 40,
        qty: "",
        poLabel: "PO-KLIEN-1 No. 1, PT Samudra, sisa 0 PCS, dipesan 50 PCS",
      }),
    ])
  })

  it("explains a need", () => {
    expect(needParts(need)).toBe("dari 50, dipesan 10")
    expect(needParts({ ...need, coveredQty: "5.000", orderedQty: "0.000" })).toBe(
      "dari 50, sudah ada 5",
    )
  })

  it("reads a stored purchase", () => {
    const row = {
      vendorId: 4,
      vendorName: "Toko Baut",
      purchaseDate: "2026-12-01",
      receiptNo: "NT-1",
      shippingCost: "1000.00",
      notes: "Cepat",
      lines: [
        {
          id: 11,
          itemId: 5,
          itemName: "Tali",
          unitId: 2,
          unitCode: "PCS",
          qty: "2.000",
          unitPrice: "1000.00",
          poItemId: 31,
          poNumber: "PO-1",
          poLineNumber: 3,
          clientName: "PT Samudra",
        },
        {
          id: 12,
          itemId: 6,
          itemName: "Baut",
          itemCode: "1",
          unitId: 2,
          unitCode: "PCS",
          qty: "1.000",
          unitPrice: "0.50",
        },
      ],
      ppnAmount: "110.00",
    } as PurchaseRow
    const form = formFromPurchase(row)
    expect(form).toMatchObject({
      receiptNo: "NT-1",
      shippingCost: "1000",
      ppnAmount: "110",
      notes: "Cepat",
    })
    expect(formFromPurchase({ ...row, ppnAmount: "0.00" }).ppnAmount).toBe("")
    expect(form.lines[0]).toMatchObject({
      key: "line-11",
      qty: "2",
      unitPrice: "1000",
      poItemId: 31,
      poLabel: "PO-1 No. 3, PT Samudra",
    })
    expect(form.lines[1]).toMatchObject({
      key: "line-12",
      itemCode: "1",
      unitPrice: "0.50",
      poItemId: null,
    })
    expect(
      formFromPurchase({ ...row, receiptNo: undefined, notes: undefined, lines: undefined }),
    ).toMatchObject({
      receiptNo: "",
      notes: "",
      lines: [],
    })
  })
})

describe("PO link of a line", () => {
  const line = {
    ...emptyLine("a"),
    itemId: 5,
    itemName: "Tali",
    unitId: 2,
    poItemId: 31,
    poLabel: "PO-1",
  }
  const item = { id: 5, name: "Tali", defaultUnitId: 9 }

  it("comes back with the same product", () => {
    const typing = { ...line, ...relinkItem(line, null) }
    expect(typing).toMatchObject({ itemId: null, poItemId: null })
    // The PO unit, not the default.
    expect({ ...typing, ...relinkItem(typing, item) }).toMatchObject({
      itemId: 5,
      unitId: 2,
      poItemId: 31,
      poLabel: "PO-1",
    })
  })

  it("comes back with the same unit", () => {
    const other = { ...line, ...relinkUnit(line, 9) }
    expect(other).toMatchObject({ unitId: 9, poItemId: null, link: { poLabel: "PO-1" } })
    expect(relinkUnit(other, 2)).toMatchObject({ unitId: 2, poItemId: 31 })
  })

  it("is dropped for another product", () => {
    expect(relinkItem(line, { id: 6, name: "Baut" })).toMatchObject({ itemId: 6, poItemId: null })
    expect(relinkItem(emptyLine("b"), item)).toMatchObject({
      itemId: 5,
      unitId: 9,
      poItemId: null,
      link: undefined,
    })
  })
})

describe("stock messages", () => {
  const at = (stockQty: string, kind = "goods") =>
    ({ lines: [{ stockQty, kind, unitCode: "PCS", itemName: "Tali" }] }) as PurchaseRow

  it("names goods that became stock", () => {
    expect(receivedText(at("0"))).toBe("Barang diterima.")
    expect(receivedText({} as PurchaseRow)).toBe("Barang diterima.")
    // A service never enters stock.
    expect(receivedText(at("2", "service"))).toBe("Barang diterima.")
    expect(receivedText(at("1450.5"))).toBe("Barang diterima. 1.450,5 PCS Tali masuk stok.")
  })

  it("says when moved goods arrive", () => {
    expect(movedText("received")).toBe("Barang dipindahkan ke stok.")
    expect(movedText("shipped")).toBe("Barang dialihkan ke stok, masuk saat barang diterima.")
    expect(movedText("ordered")).toBe("Barang dialihkan ke stok, masuk saat barang diterima.")
  })
})

describe("purchase body", () => {
  it("trims and leaves blanks out", () => {
    expect(purchaseInput(filled())).toEqual({
      vendorId: 4,
      purchaseDate: "2026-12-01",
      receiptNo: "NT-1",
      shippingCost: "1000",
      ppnAmount: "0",
      lines: [
        { itemId: 5, unitId: 2, qty: "2.5", unitPrice: "1000.1", poItemId: 31 },
        { itemId: 6, unitId: 2, qty: "1", unitPrice: "500" },
      ],
    })
    expect(purchaseInput(filled({ shippingCost: "", notes: "Cepat" }))).toMatchObject({
      shippingCost: "0",
      notes: "Cepat",
    })
    expect(purchaseInput(filled({ receiptNo: " " }))).not.toHaveProperty("receiptNo")
  })
})

describe("nota file", () => {
  it("is missing until uploaded, never on a cancelled nota", () => {
    expect(missingNota({ status: "ordered" })).toBe(true)
    expect(missingNota({ status: "ordered", receiptObjectKey: "a.pdf" })).toBe(false)
    expect(missingNota({ status: "cancelled" })).toBe(false)
  })
})

describe("one PO's rows", () => {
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

describe("purchase checks", () => {
  it("passes a complete form", () => {
    const e = purchaseErrors(filled())
    expect(e).toEqual({ fields: {}, lines: {} })
    expect(hasErrors(e)).toBe(false)
  })

  it("names every missing part", () => {
    const e = purchaseErrors({
      ...filled({ vendorId: null, purchaseDate: "", shippingCost: "1,x" }),
      lines: [{ ...emptyLine("a"), qty: "0", unitPrice: "abc" }],
    })
    expect(e.fields).toEqual({
      vendorId: "Pilih vendor dari daftar.",
      purchaseDate: "Tanggal pembelian wajib diisi.",
      shippingCost: "Ongkir harus berupa angka 0 atau lebih.",
    })
    expect(e.lines[0]).toEqual({
      item: "Pilih produk dari daftar.",
      unit: "Pilih satuan dari daftar.",
      qty: "Jumlah harus lebih dari 0.",
      unitPrice: "Harga satuan harus berupa angka 0 atau lebih.",
    })
    expect(hasErrors(e)).toBe(true)
  })

  it("refuses a year typo", () => {
    expect(purchaseErrors(filled({ purchaseDate: "0002-12-28" })).fields.purchaseDate).toBe(
      "Tanggal pembelian terlalu lama. Cek tahunnya.",
    )
  })

  it("refuses an arrival before the purchase", () => {
    const at = (expectedDate: string) =>
      purchaseErrors(filled({ expectedDate })).fields.expectedDate
    expect(at("2026-11-30")).toBe("Perkiraan tiba tidak boleh sebelum tanggal pembelian.")
    expect(at("2026-12-01")).toBeUndefined()
    expect(purchaseInput(filled({ expectedDate: "2026-12-05" })).expectedDate).toBe("2026-12-05")
    expect(purchaseInput(filled())).not.toHaveProperty("expectedDate")
  })

  it("needs a line and value for ongkir", () => {
    expect(purchaseErrors(filled({ lines: [] })).fields.lines).toBe("Tambahkan minimal satu baris.")
    const zero = filled({ lines: [{ ...filled().lines[0], unitPrice: "0" }] })
    expect(purchaseErrors(zero).fields.shippingCost).toBe(
      "Ongkir tidak dapat dibagi karena nilai barang 0.",
    )
    expect(hasErrors({ fields: {}, lines: { 0: {} } })).toBe(false)
  })
})

describe("server errors", () => {
  it("puts line fields on their line", () => {
    const err = new ApiError(
      422,
      problem(422, {
        fields: {
          receiptNo: "Nomor nota ini sudah dicatat untuk vendor yang sama.",
          "lines[1].qty": "Jumlah terlalu besar.",
          "lines[0].poItemId": "Baris PO sudah terpenuhi.",
          "lines[0].itemId": "Produk tidak aktif.",
          "lines[0].unitId": "Satuan tidak aktif.",
          "lines[0].unitPrice": "Harga salah.",
          "lines[0].other": "Lain.",
          weird: "Aneh.",
        },
      }),
      "x",
    )
    expect(serverErrors(err)).toEqual({
      fields: { receiptNo: "Nomor nota ini sudah dicatat untuk vendor yang sama." },
      lines: {
        0: {
          target: "Baris PO sudah terpenuhi.",
          item: "Produk tidak aktif.",
          unit: "Satuan tidak aktif.",
          unitPrice: "Harga salah.",
        },
        1: { qty: "Jumlah terlalu besar." },
      },
      banner: "Lain. Aneh.",
    })
  })

  it("says a stale save plainly", () => {
    const err = new ApiError(409, problem(409, { code: "version_conflict" }), "x")
    expect(serverErrors(err).banner).toBe(
      "Pembelian ini baru saja diubah orang lain, jadi isian ini belum tersimpan. Buka notanya di tab lain untuk mencocokkan, lalu muat ulang halaman ini.",
    )
    expect(serverErrors(new Error("offline")).banner).toBe("offline")
    expect(serverErrors(new ApiError(500, null, "Server galat.")).banner).toBe("Server galat.")
  })
})

describe("cost preview", () => {
  it("spreads ongkir by value", () => {
    expect(preview(filled())).toEqual({
      lines: [
        { lineTotal: "2500.25", share: "833.35", landed: "1333.44" },
        { lineTotal: "500.00", share: "166.65", landed: "666.65" },
      ],
      goods: "3000.25",
      total: "4000.25",
      goodsZero: false,
    })
  })

  it("adds PPN to the total, never to the cost", () => {
    const plain = preview(filled())
    expect(preview(filled({ ppnAmount: "330.03" }))).toEqual({ ...plain, total: "4330.28" })
  })

  it("flags ongkir on lines worth nothing", () => {
    const p = preview(filled({ lines: [{ ...emptyLine("a"), qty: "1", unitPrice: "0" }] }))
    expect(p.goodsZero).toBe(true)
    expect(p.lines).toEqual([{ lineTotal: "0.00", share: "0.00", landed: "0.00" }])
  })
})

describe("PO targets", () => {
  it("labels a PO and its need", () => {
    expect(poLabel(undefined)).toBe("Belum ada No. PO")
    expect(poLabel("A")).toBe("PO A")
    expect(poLabel("PO/SCN/0092")).toBe("PO/SCN/0092")
    expect(poLabel("po 12")).toBe("po 12")
    expect(poLabel("PORT-1")).toBe("PO PORT-1")
    expect(needLabel(need)).toBe("PO-KLIEN-1 No. 1, PT Samudra, sisa 40 PCS, dipesan 10 PCS")
  })

  it("offers needs of the same product and unit, the kept link first", () => {
    const line = { ...filled().lines[0], poItemId: 77, poLabel: "PO Lama, PT Lama" }
    const other = { ...need, poItemId: 33, unitId: 3 }
    expect(untukOptions(line, [need, other, { ...need, poItemId: 77 }])).toEqual([
      { value: 77, label: "PO Lama, PT Lama" },
      { value: 31, label: "PO-KLIEN-1 No. 1, PT Samudra, sisa 40 PCS, dipesan 10 PCS" },
    ])
    expect(untukOptions(emptyLine("x"), [need])).toEqual([])
    expect(untukOptions({ ...line, poLabel: undefined }, [need])).toEqual([
      { value: 31, label: "PO-KLIEN-1 No. 1, PT Samudra, sisa 40 PCS, dipesan 10 PCS" },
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

describe("Untuk lookup", () => {
  it("labels a need without an order", () => {
    expect(needLabel({ ...need, orderedQty: "0.000" })).toBe(
      "PO-KLIEN-1 No. 1, PT Samudra, sisa 40 PCS",
    )
  })

  it("keeps a need whose PO name differs", () => {
    const renamed = { ...filled().lines[0], itemName: "Tali Tambat Nylon 20mm" }
    const ordered = { ...need, itemName: "Tali Tambat 20mm" }
    expect(untukOptions(renamed, [ordered])).toEqual([
      { value: need.poItemId, label: needLabel(ordered) },
    ])
  })
})

describe("nota status", () => {
  it("shows a late nota as Terlambat", () => {
    expect(purchaseView({ status: "shipped", late: true })).toBe("late")
    expect(purchaseView({ status: "shipped", late: false })).toBe("shipped")
  })

  it.each([
    ["ordered", true, true],
    ["ordered", false, false],
    ["received", false, false],
    ["cancelled", false, true],
  ] as const)("%s, late %s buys again %s", (status, late, want) => {
    expect(canBuyAgain({ status, late })).toBe(want)
  })

  it("asks the API for late separately", () => {
    const page = { limit: 10, offset: 0 }
    expect(orderParams("a", "late", page)).toEqual({ q: "a", late: 1, ...page })
    expect(orderParams("", "need", page)).toEqual({ state: "need", ...page })
    expect(orderParams("", null, page)).toEqual(page)
  })
})

describe("needs per vendor", () => {
  const unknown = { ...need, poItemId: 50, vendorId: undefined, vendorName: undefined }
  const other = { ...need, poItemId: 51, vendorId: 8, vendorName: "Toko Tali" }

  it("makes one group each, unknown last", () => {
    const groups = groupNeeds([unknown, need, other, { ...need, poItemId: 52 }])
    expect(groups.map((g) => [g.vendorName, g.rows.map((n) => n.poItemId)])).toEqual([
      ["Toko Baut", [31, 52]],
      ["Toko Tali", [51]],
      ["", [50]],
    ])
  })

  it("is ready with a vendor and every price", () => {
    const of = (...rows: PurchaseNeedRow[]) => isReadyGroup(groupNeeds(rows)[0])
    expect(of(need)).toBe(true)
    expect(of(need, { ...need, unitCost: undefined })).toBe(false)
    expect(of(unknown)).toBe(false)
    expect(isReadyGroup({ vendorId: 4, vendorName: "Toko Baut", rows: [] })).toBe(false)
  })
})

describe("zeroPriced", () => {
  const line = { ...emptyLine("a"), itemName: "Baut" }
  const form = (unitPrice: string) => ({
    ...formFromNeeds([], "2026-12-30"),
    lines: [{ ...line, unitPrice }],
  })
  it("asks before a free line is saved", () => {
    expect(zeroPriced(form("0"))).toBe(
      "Harga masih 0: Baut. Simpan sekali lagi kalau memang gratis.",
    )
    expect(zeroPriced(form("1000"))).toBeNull()
  })
})

describe("orderedElsewhere", () => {
  const form = (qty: string) => filled({ lines: [{ ...emptyLine("a"), poItemId: 31, qty }] })

  it("names a line another nota already ordered", () => {
    expect(orderedElsewhere(form("41"), [need])).toBe(
      "Sudah dipesan di nota lain: Tali Tambat (10 PCS). Simpan sekali lagi kalau memang mau membeli lebih.",
    )
    expect(orderedElsewhere(form("40"), [need])).toBeNull()
    expect(orderedElsewhere(form("60"), [{ ...need, orderedQty: "0" }])).toBeNull()
  })

  it("leaves out what this nota ordered itself", () => {
    const stored = { lines: [{ poItemId: 31, poQty: "10.000" }] } as PurchaseRow
    expect(orderedElsewhere(form("60"), [need], stored)).toBeNull()
  })
})

describe("Beli Ulang", () => {
  const line = {
    id: 11,
    itemId: 5,
    itemName: "Tali",
    unitId: 2,
    unitCode: "PCS",
    qty: "12.000",
    poQty: "10.000",
    unitPrice: "1000.00",
    poItemId: 31,
  }
  const nota = {
    vendorId: 4,
    vendorName: "Toko Baut",
    status: "ordered",
    purchaseDate: "2026-12-01",
    expectedDate: "2026-12-05",
    receiptNo: "NT-1",
    shippingCost: "1000.00",
    lines: [line, { ...line, id: 12, poItemId: undefined, qty: "3.000" }],
  } as PurchaseRow
  const today = "2026-12-30"
  const qtys = (needs: PurchaseNeedRow[]) => formAgain(nota, needs, today).lines.map((l) => l.qty)

  it("starts a new nota from the old one", () => {
    const form = formAgain(nota, [need], today)
    expect(form).toMatchObject({
      vendorId: 4,
      purchaseDate: today,
      expectedDate: "",
      receiptNo: "",
      shippingCost: "0",
    })
    expect(form.lines).toMatchObject([
      { qty: "12", unitPrice: "1000", poItemId: 31 },
      { qty: "3", poItemId: null },
    ])
  })

  it("leaves out what another nota ordered after a cancel", () => {
    const cancelled = { ...nota, status: "cancelled" as const }
    const left = (over: Partial<PurchaseNeedRow>) =>
      formAgain(cancelled, [{ ...need, ...over }], today).lines.map((l) => l.qty)
    expect(left({ coveredQty: "35.000" })).toEqual(["5", "3"])
    expect(left({ orderedQty: "50.000" })).toEqual(["3"])
  })

  it("asks only for what is still missing", () => {
    expect(qtys([{ ...need, coveredQty: "46.000" }])).toEqual(["4", "3"])
    expect(qtys([{ ...need, coveredQty: "40.000" }])).toEqual(["12", "3"])
    expect(qtys([{ ...need, coveredQty: "50.000" }])).toEqual(["3"])
    expect(qtys([])).toEqual(["3"])
    expect(formAgain({ ...nota, lines: [line] } as PurchaseRow, [], today)).toEqual({
      ...emptyPurchaseForm(today),
      vendorId: 4,
      vendorName: "Toko Baut",
    })
  })
})
