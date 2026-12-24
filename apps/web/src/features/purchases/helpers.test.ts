import { describe, expect, it } from "vitest"
import { ApiError } from "@/lib/api-client"
import { problem } from "@/test/problem"
import type { PurchaseNeedRow, PurchaseRow } from "@/types/api"
import {
  emptyLine,
  emptyPurchaseForm,
  formFromNeeds,
  formFromPurchase,
  hasErrors,
  moveError,
  needLabel,
  needParts,
  type PurchaseForm,
  poLabel,
  preview,
  purchaseErrors,
  purchaseInput,
  purchaseParams,
  qtyFromStored,
  qtyShown,
  qtyTyped,
  serverErrors,
  untukOptions,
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
    receiptNo: " NT-1 ",
    shippingCost: "1000",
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
    ["2.5", "2.5"],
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
      receiptNo: "",
      shippingCost: "0",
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
        poLabel: "PO PO-KLIEN-1, PT Samudra",
      },
      expect.objectContaining({ key: "need-32", unitPrice: "", poItemId: 32 }),
    ])
    const mixed = formFromNeeds([need, { ...need, poItemId: 33, vendorId: 8 }], "2026-12-24")
    expect(mixed.lines.map((l) => l.unitPrice)).toEqual(["11000", ""])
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
    expect(all.lines).toEqual([expect.objectContaining({ poItemId: 40, qty: "" })])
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
    } as PurchaseRow
    const form = formFromPurchase(row)
    expect(form).toMatchObject({ receiptNo: "NT-1", shippingCost: "1000", notes: "Cepat" })
    expect(form.lines[0]).toMatchObject({
      key: "line-11",
      qty: "2",
      unitPrice: "1000",
      poItemId: 31,
      poLabel: "PO PO-1, PT Samudra",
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

describe("purchase body", () => {
  it("trims and leaves blanks out", () => {
    expect(purchaseInput(filled(), true)).toEqual({
      vendorId: 4,
      purchaseDate: "2026-12-01",
      receiptNo: "NT-1",
      shippingCost: "1000",
      lines: [
        { itemId: 5, unitId: 2, qty: "2.5", unitPrice: "1000.1", poItemId: 31 },
        { itemId: 6, unitId: 2, qty: "1", unitPrice: "500" },
      ],
      receive: true,
    })
    expect(purchaseInput(filled({ shippingCost: "", notes: "Cepat" }), false)).toMatchObject({
      shippingCost: "0",
      notes: "Cepat",
    })
    expect(purchaseInput(filled(), false)).not.toHaveProperty("receive")
    expect(purchaseInput(filled({ receiptNo: " " }), false)).not.toHaveProperty("receiptNo")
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
      vendorId: "Pilih vendor.",
      purchaseDate: "Tanggal pembelian wajib diisi.",
      shippingCost: "Ongkir harus berupa angka 0 atau lebih.",
    })
    expect(e.lines[0]).toEqual({
      item: "Pilih produk.",
      unit: "Pilih satuan.",
      qty: "Jumlah harus lebih dari 0.",
      unitPrice: "Harga satuan harus berupa angka 0 atau lebih.",
    })
    expect(hasErrors(e)).toBe(true)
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
      "Pembelian ini baru saja diubah orang lain. Muat ulang halaman lalu ulangi.",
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
    expect(needLabel(need)).toBe("PO PO-KLIEN-1, PT Samudra, sisa 40 PCS, dipesan 10 PCS")
  })

  it("offers needs of the same product and unit, the kept link first", () => {
    const line = { ...filled().lines[0], poItemId: 77, poLabel: "PO Lama, PT Lama" }
    const other = { ...need, poItemId: 33, unitId: 3 }
    expect(untukOptions(line, [need, other, { ...need, poItemId: 77 }])).toEqual([
      { value: 77, label: "PO Lama, PT Lama" },
      { value: 31, label: "PO PO-KLIEN-1, PT Samudra, sisa 40 PCS, dipesan 10 PCS" },
    ])
    expect(untukOptions(emptyLine("x"), [need])).toEqual([])
    expect(untukOptions({ ...line, poLabel: undefined }, [need])).toEqual([
      { value: 31, label: "PO PO-KLIEN-1, PT Samudra, sisa 40 PCS, dipesan 10 PCS" },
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
      "PO PO-KLIEN-1, PT Samudra, sisa 40 PCS",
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
