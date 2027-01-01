import { describe, expect, it } from "vitest"
import { ApiError } from "@/lib/api-client"
import { problem } from "@/test/problem"
import { filled, need } from "@/test/purchase-form"
import type { PurchaseNeedRow, PurchaseRow } from "@/types/api"
import {
  costPreview,
  emptyLine,
  emptyPurchaseForm,
  formFromNeeds,
  formFromPurchase,
  hasErrors,
  purchaseErrors,
  purchaseInput,
  qtyFromStored,
  qtyShown,
  qtyTyped,
  relinkItem,
  relinkUnit,
  reorderForm,
  serverErrors,
} from "./purchaseInput"
import { needParts } from "./purchaseNeeds"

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
      lines: [emptyLine("added-0")],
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

  it("lets a price wait while ordered", () => {
    const blank = filled({ shippingCost: "", lines: [{ ...filled().lines[0], unitPrice: "" }] })
    expect(hasErrors(purchaseErrors(blank))).toBe(false)
    expect(purchaseInput(blank).lines[0].unitPrice).toBe("0")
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

  it("needs a line and value for shipping", () => {
    expect(purchaseErrors(filled({ lines: [] })).fields.lines).toBe("Tambahkan minimal 1 baris.")
    const worthless = filled({ lines: [{ ...filled().lines[0], unitPrice: "0" }] })
    expect(purchaseErrors(worthless).fields.shippingCost).toBe(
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
      "Pembelian ini sudah berubah sejak halaman ini dibuka, mungkin dari simpanan Anda tadi atau oleh pengguna lain. Buka notanya di tab lain untuk mencocokkan, lalu muat ulang halaman ini.",
    )
    expect(serverErrors(new Error("offline")).banner).toBe("offline")
    expect(serverErrors(new ApiError(500, null, "Server galat.")).banner).toBe(
      "Gagal menyimpan pembelian.",
    )
  })
})

describe("cost preview", () => {
  it("spreads shipping by value", () => {
    expect(costPreview(filled())).toEqual({
      lines: [
        { lineTotal: "2500.25", landed: "1333.44" },
        { lineTotal: "500.00", landed: "666.65" },
      ],
      goods: "3000.25",
      total: "4000.25",
      noGoodsValue: false,
    })
  })

  it("adds PPN to the total, never to the cost", () => {
    const plain = costPreview(filled())
    expect(costPreview(filled({ ppnAmount: "330.03" }))).toEqual({ ...plain, total: "4330.28" })
  })

  it("flags shipping on lines worth nothing", () => {
    const p = costPreview(filled({ lines: [{ ...emptyLine("a"), qty: "1", unitPrice: "0" }] }))
    expect(p.noGoodsValue).toBe(true)
    expect(p.lines).toEqual([{ lineTotal: "0.00", landed: "0.00" }])
  })
})

describe("repurchase of a late or cancelled purchase", () => {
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
  const purchase = {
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
  const qtys = (needs: PurchaseNeedRow[]) =>
    reorderForm(purchase, needs, today).lines.map((l) => l.qty)

  it("starts a purchase from the lines of an earlier purchase", () => {
    const form = reorderForm(purchase, [need], today)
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

  it("leaves out what another purchase ordered after a cancel", () => {
    const cancelled = { ...purchase, status: "cancelled" as const }
    const left = (over: Partial<PurchaseNeedRow>) =>
      reorderForm(cancelled, [{ ...need, ...over }], today).lines.map((l) => l.qty)
    expect(left({ coveredQty: "35.000" })).toEqual(["5", "3"])
    expect(left({ orderedQty: "50.000" })).toEqual(["3"])
  })

  it("asks only for what is still missing", () => {
    expect(qtys([{ ...need, coveredQty: "46.000" }])).toEqual(["4", "3"])
    expect(qtys([{ ...need, coveredQty: "40.000" }])).toEqual(["12", "3"])
    expect(qtys([{ ...need, coveredQty: "50.000" }])).toEqual(["3"])
    expect(qtys([])).toEqual(["3"])
    expect(reorderForm({ ...purchase, lines: [line] } as PurchaseRow, [], today)).toEqual({
      ...emptyPurchaseForm(today),
      vendorId: 4,
      vendorName: "Toko Baut",
    })
  })
})
