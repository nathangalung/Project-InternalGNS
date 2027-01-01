import { describe, expect, it } from "vitest"
import type { QuotationDetail, QuotationItemRow, QuotationStatusEvent } from "@/types/api"
import {
  historyAction,
  historyDate,
  toItemInput,
  toQuotationView,
  toTableRow,
  toWizardProduct,
} from "./adapters"

function item(over: Partial<QuotationItemRow>): QuotationItemRow {
  return {
    id: 1,
    quotationId: 7,
    lineNumber: 1,
    itemType: "product",
    requestedName: "Rope",
    qty: "2",
    sellingPrice: "100",
    costPrice: "60",
    discountPct: "0",
    totalSelling: "200",
    discountAmount: "0",
    subtotal: "200",
    isAvailable: true,
    isChecked: true,
    createdByName: "Budi",
    createdAt: "2026-09-01T00:00:00Z",
    ...over,
  }
}

function detail(items: QuotationItemRow[]): QuotationDetail {
  return {
    id: 7,
    quotationNo: "Q-7",
    version: 1,
    companyClientId: 42,
    companyClientName: "PT Laut",
    status: "draft",
    discountPct: "0",
    productTotal: "200",
    total: "200",
    totalDiscount: "0",
    subtotal: "200",
    otherTaxBase: "183",
    ppnAmount: "22",
    grandTotal: "222",
    ppnEnabled: true,
    shippingPpn: true,
    rowVersion: 1,
    createdAt: "2026-09-01T00:00:00Z",
    updatedAt: "2026-09-01T00:00:00Z",
    items,
    history: [],
    allowedTransitions: [],
    canRevise: false,
    locks: [],
  }
}

function event(over: Partial<QuotationStatusEvent>): QuotationStatusEvent {
  return { id: 1, toStatus: "draft", changedBy: 1, changedAt: "2026-09-01T00:00:00Z", ...over }
}

describe("toQuotationView link ids", () => {
  it("carries the client id", () => {
    expect(toQuotationView(detail([]), () => "").clientId).toBe(42)
  })

  it("prefers the offered item over the requested item", () => {
    const rows = toQuotationView(
      detail([
        item({ id: 11, offeredItemId: 5, requestedItemId: 9 }),
        item({ id: 12, requestedItemId: 9 }),
        item({ id: 13 }),
      ]),
      () => "PCS",
    ).products
    expect(rows.map((r) => r.itemId)).toEqual([5, 9, undefined])
    expect(rows.map((r) => r.lineId)).toEqual([11, 12, 13])
  })

  it("carries the vendor, its store and the product link", () => {
    const [row] = toQuotationView(
      detail([
        item({
          id: 1,
          vendorId: 7,
          vendorName: "PT Laut",
          productUrl: "https://toko.example/rope",
          vendorStoreUrl: "https://toko.example",
        }),
      ]),
      () => "PCS",
    ).products
    expect([row.vendorId, row.vendor, row.productUrl, row.vendorStoreUrl]).toEqual([
      7,
      "PT Laut",
      "https://toko.example/rope",
      "https://toko.example",
    ])
  })

  it("leaves shipping out of the product rows", () => {
    const rows = toQuotationView(
      detail([item({ id: 1 }), item({ id: 2, itemType: "shipping", offeredItemId: 3 })]),
      () => "",
    ).products
    expect(rows).toHaveLength(1)
  })
})

describe("historyAction wording", () => {
  it("names the creation status", () => {
    expect(historyAction(event({ note: "Quotation dibuat" }))).toBe("Dibuat sebagai Draf")
  })

  it("shows the transition and its note", () => {
    expect(historyAction(event({ fromStatus: "sent", toStatus: "revision", note: "harga" }))).toBe(
      "Dikirim menjadi Revisi: harga",
    )
  })

  it("omits an empty note", () => {
    expect(historyAction(event({ fromStatus: "draft", toStatus: "sent" }))).toBe(
      "Draf menjadi Dikirim",
    )
  })

  it("shows a client change by its note alone", () => {
    const note = "Klien diganti dari PT Lama menjadi PT Baru"
    expect(historyAction(event({ fromStatus: "draft", toStatus: "draft", note }))).toBe(note)
  })

  it("names a same-status row without a note by its status", () => {
    expect(historyAction(event({ fromStatus: "draft", toStatus: "draft" }))).toBe("Draf")
  })
})

describe("toQuotationView offered item", () => {
  it("shows the offered name and IMPA, keeping the request", () => {
    const [row] = toQuotationView(
      detail([
        item({
          requestedName: "Tali 12mm",
          requestedImpa: "111",
          offeredItemId: 5,
          offeredName: "Rope Nylon 12mm",
          offeredImpa: "211001",
        }),
      ]),
      () => "",
    ).products
    expect(row.name).toBe("Rope Nylon 12mm")
    expect(row.impaCode).toBe("211001")
    expect(row.requestedName).toBe("Tali 12mm")
    expect(row.requestedImpa).toBe("111")
  })

  it("falls back to the request without an offer", () => {
    const [row] = toQuotationView(detail([item({ requestedImpa: "111" })]), () => "").products
    expect(row.name).toBe("Rope")
    expect(row.impaCode).toBe("111")
  })
})

describe("status labels", () => {
  it("labels a cancelled quotation", () => {
    const d = { ...detail([]), status: "cancelled" as const }
    expect(toQuotationView(d, () => "").status).toBe("Dibatalkan")
  })

  it("keeps hidden totals absent in the table", () => {
    const row = toTableRow({
      id: 1,
      quotationNo: "Q-1",
      version: 1,
      companyClientId: 4,
      companyName: "PT Laut",
      status: "draft",
      totalCost: "5000",
      productCount: 1,
      createdAt: "2026-09-01T00:00:00Z",
    })
    expect(row.total).toBeUndefined()
    expect(row.totalCost).toBe("Rp5.000")
  })

  it("marks a detail without selling price", () => {
    const d = detail([])
    expect(toQuotationView(d, () => "").seesSelling).toBe(true)
    expect(toQuotationView({ ...d, grandTotal: undefined }, () => "").seesSelling).toBe(false)
  })

  it("sends no selling price for a role that sets no price", () => {
    const p = toWizardProduct(item({ id: 1, sellingPrice: "100", costPrice: "60" }), 1, "PCS")
    expect(toItemInput(p, 3, false)).toMatchObject({ sellingPrice: undefined, costPrice: "60" })
    expect(toItemInput(p, 3)).toMatchObject({ sellingPrice: "100" })
  })

  it("shows the Indonesian label of a sent quotation in the table", () => {
    const row = toTableRow({
      id: 1,
      quotationNo: "Q-1",
      version: 1,
      companyClientId: 4,
      companyName: "PT Laut",
      status: "sent",
      grandTotal: "10",
      subtotal: "10",
      totalDiscount: "0",
      totalCost: "5",
      productCount: 1,
      createdAt: "2026-09-01T00:00:00Z",
    })
    expect(row.status).toBe("Dikirim")
  })
})

describe("historyDate actor", () => {
  it("marks a move with no user as Sistem", () => {
    expect(historyDate(event({ changedBy: null }))).toMatch(/· Sistem$/)
  })

  it("names the user who moved it", () => {
    expect(historyDate(event({ changedBy: 1, changedByName: "Bagian Jual" }))).toMatch(
      /· Bagian Jual$/,
    )
  })
})

describe("edit wizard lines", () => {
  const cases: {
    title: string
    over: Partial<QuotationItemRow>
    impaCode: string
    name: string
  }[] = [
    {
      title: "offered differs from the request",
      over: {
        requestedImpa: "111",
        requestedName: "Tali",
        offeredItemId: 5,
        offeredImpa: "222",
        offeredName: "Rope 12mm",
      },
      impaCode: "222",
      name: "Rope 12mm",
    },
    {
      title: "only an offered name",
      over: {
        requestedImpa: "111",
        requestedName: "Tali",
        offeredItemId: 5,
        offeredName: "Rope 12mm",
      },
      impaCode: "111",
      name: "Rope 12mm",
    },
    {
      title: "no offered fields",
      over: { requestedImpa: "111", requestedName: "Tali" },
      impaCode: "111",
      name: "Tali",
    },
  ]

  for (const c of cases) {
    it(`shows the detail's item: ${c.title}`, () => {
      const line = item(c.over)
      const wiz = toWizardProduct(line, 1, "PCS")
      const [row] = toQuotationView(detail([line]), () => "PCS").products
      expect(wiz.impaCode).toBe(c.impaCode)
      expect(wiz.name).toBe(c.name)
      expect(row.impaCode).toBe(wiz.impaCode)
      expect(row.name).toBe(wiz.name)
      expect(wiz.requestedName).toBe(c.over.requestedName)
      expect(wiz.requestedImpa).toBe(c.over.requestedImpa)
    })
  }

  const roundTrips: { name: string; over: Partial<QuotationItemRow>; impa: string | undefined }[] =
    [
      {
        name: "a request with its own code",
        over: { requestedImpa: "111", offeredItemId: 5, offeredImpa: "222", offeredName: "Rope" },
        impa: "111",
      },
      {
        name: "a code-less request for a catalog offer",
        over: { offeredItemId: 5, offeredImpa: "222", offeredName: "Rope" },
        impa: undefined,
      },
      {
        name: "a free-text line keeps its code",
        over: { requestedImpa: "333" },
        impa: "333",
      },
      {
        name: "a code-less free-text line",
        over: {},
        impa: undefined,
      },
    ]

  for (const c of roundTrips) {
    it(`saves the request as stored: ${c.name}`, () => {
      const line = item({ requestedName: "Tali", ...c.over })
      const input = toItemInput(toWizardProduct(line, 1, "PCS"), 3)
      expect(input.requestedImpa).toBe(c.impa)
      expect(input.requestedName).toBe("Tali")
      expect(input.offeredItemId).toBe(c.over.offeredItemId)
      expect(input.unitId).toBe(3)
    })
  }
})

describe("unreadable money", () => {
  it("shows 0 for every total the server sent as junk", () => {
    const d = {
      ...detail([]),
      grandTotal: "x",
      subtotal: "x",
      otherTaxBase: "x",
      ppnAmount: "x",
      totalDiscount: "x",
      discountPct: "x",
    }
    expect(toQuotationView(d, () => "")).toMatchObject({
      grandTotal: 0,
      subtotal: 0,
      otherTaxBase: 0,
      ppnAmount: 0,
      totalDiscount: 0,
      discountPct: 0,
    })
  })

  it("zeroes a junk price and its profit", () => {
    const [row] = toQuotationView(detail([item({ sellingPrice: "x" })]), () => "").products
    expect(row).toMatchObject({ unitPrice: 0, unitProfit: 0 })
  })

  it("takes the product discount off the line profit", () => {
    const d = { ...detail([item({ sellingPrice: "1000", costPrice: "600" })]), discountPct: "10" }
    expect(toQuotationView(d, () => "").products[0]?.unitProfit).toBe(300)
  })

  it("treats an unknown cost as 0, so the whole price is profit", () => {
    const [row] = toQuotationView(detail([item({ costPrice: undefined })]), () => "").products
    expect(row).toMatchObject({ unitPrice: 100, unitProfit: 100 })
    expect(toWizardProduct(item({ costPrice: undefined }), 1, "PCS").costPrice).toBeNull()
  })

  it("zeroes junk prices in the edit wizard", () => {
    const wiz = toWizardProduct(item({ sellingPrice: "x", costPrice: "y" }), 1, "PCS")
    expect(wiz).toMatchObject({ sellingPrice: 0, costPrice: null })
  })

  it("zeroes a junk shipping cost", () => {
    const ship = item({ itemType: "shipping", requestedName: "Kirim", sellingPrice: "x" })
    expect(toQuotationView(detail([ship]), () => "").shipping.unitPrice).toBe(0)
  })

  it("prints the raw table totals when they are not numbers", () => {
    const row = toTableRow({
      id: 1,
      quotationNo: "Q-1",
      version: 1,
      companyClientId: 4,
      companyName: "PT Laut",
      status: "draft",
      grandTotal: "n/a",
      subtotal: "0",
      totalDiscount: "0",
      totalCost: "-",
      productCount: 0,
      createdAt: "2026-09-01T12:00:00Z",
    })
    expect(row).toMatchObject({ total: "n/a", totalCost: "-", date: "01 Sep 2026" })
  })

  it("formats numeric table totals the Indonesian way", () => {
    const row = toTableRow({
      id: 1,
      quotationNo: "Q-1",
      version: 2,
      companyClientId: 4,
      companyName: "PT Laut",
      status: "sent",
      grandTotal: "1250000",
      subtotal: "0",
      totalDiscount: "0",
      totalCost: "900000.5",
      productCount: 1,
      createdAt: "2026-09-01T12:00:00Z",
    })
    expect(row).toMatchObject({
      id: "1",
      clientId: 4,
      total: "Rp1.250.000",
      totalCost: "Rp900.000,50",
    })
  })
})

describe("toQuotationView shipping and history", () => {
  it("reads the shipping line with its destination and days", () => {
    const ship = item({
      itemType: "shipping",
      requestedName: "Kirim Batam",
      sellingPrice: "50000",
      shipDestination: "Batam",
      shippingDays: 2,
    })
    expect(toQuotationView(detail([ship]), () => "").shipping).toEqual({
      name: "Kirim Batam",
      deadline: "",
      unitPrice: 50000,
      address: "Batam",
      days: 2,
    })
  })

  it("has a blank shipping row without shipping", () => {
    expect(toQuotationView(detail([item({})]), () => "").shipping).toEqual({
      name: "",
      deadline: "",
      unitPrice: 0,
    })
  })

  it("lists every status event, oldest first as sent", () => {
    const d = {
      ...detail([]),
      history: [
        event({ id: 1, toStatus: "draft" }),
        event({ id: 2, fromStatus: "draft", toStatus: "sent", changedBy: null }),
      ],
    }
    const history = toQuotationView(d, () => "").history
    expect(history.map((h) => h.action)).toEqual(["Dibuat sebagai Draf", "Draf menjadi Dikirim"])
    expect(history[1].date).toMatch(/· Sistem$/)
  })
})

describe("wizard line identity", () => {
  it("uses the fallback id for a line the server has not numbered", () => {
    const line = { ...item({}), id: undefined } as unknown as QuotationItemRow
    expect(toWizardProduct(line, 99, "PCS").id).toBe(99)
  })

  it("saves the offered name when the request has none", () => {
    const wiz = { ...toWizardProduct(item({ requestedName: "Tali" }), 1, "PCS"), requestedName: "" }
    expect(toItemInput(wiz, 3).requestedName).toBe("Tali")
  })
})

describe("vendor and no-offer round trip", () => {
  it("loads the vendor and the no-offer flag from a stored line", () => {
    const p = toWizardProduct(
      item({ vendorProductId: 5, vendorId: 9, vendorName: "Vendor Lama", isAvailable: false }),
      1,
      "PCS",
    )
    expect([p.vendor, p.vendorId, p.vendorProductId, p.noOffer]).toEqual([
      "Vendor Lama",
      9,
      5,
      true,
    ])
  })

  it("sends a picked vendor that is not linked yet", () => {
    const p = toWizardProduct(item({ isAvailable: true }), 1, "PCS")
    const input = toItemInput({ ...p, vendorProductId: undefined, vendorId: 9 }, 3)
    expect([input.vendorId, input.vendorProductId, input.isAvailable]).toEqual([
      9,
      undefined,
      undefined,
    ])
  })

  // Offered lines only send the link.
  it("sends the typed link with an offered line only", () => {
    const p = toWizardProduct(item({ vendorProductId: 5, vendorId: 9 }), 1, "PCS")
    const link = "https://toko.example/tali"
    expect(toItemInput({ ...p, productUrl: link }, 3).productUrl).toBe(link)
    expect(toItemInput({ ...p, productUrl: "" }, 3).productUrl).toBe("")
    expect(toItemInput(p, 3).productUrl).toBeUndefined()
    expect(toItemInput({ ...p, productUrl: link, noOffer: true }, 3).productUrl).toBeUndefined()
  })

  it("does not send the vendor id once the link exists", () => {
    const p = toWizardProduct(item({ vendorProductId: 5, vendorId: 9 }), 1, "PCS")
    expect(toItemInput(p, 3).vendorId).toBeUndefined()
  })

  it("sends a no-offer line unpriced and without a vendor", () => {
    const p = toWizardProduct(item({ vendorProductId: 5, vendorId: 9 }), 1, "PCS")
    const input = toItemInput({ ...p, noOffer: true, sellingPrice: 150, costPrice: 90 }, 3)
    expect(input).toMatchObject({ isAvailable: false, sellingPrice: "0" })
    expect(input.costPrice).toBeUndefined()
    expect([input.vendorId, input.vendorProductId]).toEqual([undefined, undefined])
  })
})

describe("detail rows", () => {
  it("carry the vendor and the no-offer flag", () => {
    const [offered, notOffered] = toQuotationView(
      detail([
        item({ vendorName: "Vendor Lama" }),
        item({ id: 2, lineNumber: 2, isAvailable: false }),
      ]),
      () => "",
    ).products
    expect([offered.vendor, offered.noOffer]).toEqual(["Vendor Lama", false])
    expect(notOffered.noOffer).toBe(true)
  })
})

describe("toQuotationView discount steps", () => {
  // A 50 share on 200.
  it("takes each line's stored share off its profit", () => {
    const d = {
      ...detail([item({ subtotal: "150", discountAmount: "50" })]),
      discountSteps: [{ kind: "nominal" as const, value: "50.00", amount: "50.00" }],
    }
    const q = toQuotationView(d, () => "")
    expect(q.products[0]?.unitProfit).toBe(15)
    expect(q.discounts).toEqual([{ label: "Diskon Produk", amount: 50 }])
  })

  it("keeps the percent rule without steps", () => {
    const d = { ...detail([item({ subtotal: "180" })]), discountPct: "10" }
    expect(toQuotationView(d, () => "").products[0]?.unitProfit).toBe(30)
  })
})

describe("line check", () => {
  it("carries the stored check into the editor and back", () => {
    const p = toWizardProduct(item({ isChecked: false }), 1, "PCS")
    expect(p.checked).toBe(false)
    expect(toItemInput(p, 3).isChecked).toBe(false)
    expect(toItemInput({ ...p, noOffer: true }, 3).isChecked).toBe(false)
  })

  it("leaves the check out for a line the wizard added", () => {
    const p = { ...toWizardProduct(item({}), 1, "PCS"), checked: undefined }
    expect(toItemInput(p, 3)).not.toHaveProperty("isChecked", false)
    expect(toItemInput(p, 3).isChecked).toBeUndefined()
  })

  it("flags an unchecked line only while the quotation is a draft", () => {
    const d = detail([item({ id: 1 }), item({ id: 2, isChecked: false })])
    expect(toQuotationView(d, () => "").products.map((r) => r.unchecked)).toEqual([false, true])
    const sent = { ...d, status: "sent" as const }
    expect(toQuotationView(sent, () => "").products.map((r) => r.unchecked)).toEqual([false, false])
  })
})

describe("internal note and line authors", () => {
  const stored = item({
    internalNote: "Cek ukuran",
    editedByName: "Siti",
    editedAt: "2026-09-02T00:00:00Z",
  })
  const authors = {
    createdBy: { name: "Budi", at: "2026-09-01T00:00:00Z" },
    editedBy: { name: "Siti", at: "2026-09-02T00:00:00Z" },
  }

  it("reach the wizard and the detail", () => {
    expect(toWizardProduct(stored, 1, "PCS")).toMatchObject({
      internalNote: "Cek ukuran",
      ...authors,
    })
    expect(toQuotationView(detail([stored]), () => "").products[0]).toMatchObject({
      internalNote: "Cek ukuran",
      ...authors,
    })
    expect(toWizardProduct(item({}), 1, "PCS").editedBy).toBeUndefined()
  })

  it("saves the note, unoffered lines included", () => {
    const p = toWizardProduct(stored, 1, "PCS")
    expect(toItemInput(p, 2).internalNote).toBe("Cek ukuran")
    expect(toItemInput({ ...p, noOffer: true }, 2).internalNote).toBe("Cek ukuran")
  })
})
