import { describe, expect, it } from "vitest"
import {
  applyUntouched,
  costWarning,
  expiredNote,
  linkedVendorOption,
  mergeVendorOptions,
  offerHint,
  recommendationFields,
  stockText,
  storedCosts,
  withSavedVendors,
} from "./autofill"
import type { VendorOption } from "./productAddForm"

describe("mergeVendorOptions", () => {
  const linked: VendorOption[] = [
    { name: "Vendor Mahal", price: 120, vendorId: 2, vendorProductId: 20 },
    { name: "Vendor Murah", price: 100, vendorId: 1, vendorProductId: 10 },
  ]

  it("lists linked vendors cheapest first, then other vendors from the search", () => {
    const out = mergeVendorOptions(linked, [
      { id: 1, name: "Vendor Murah" },
      { id: 3, name: "Vendor Baru" },
    ])
    expect(out).toEqual([
      { name: "Vendor Murah", price: 100, vendorId: 1, vendorProductId: 10 },
      { name: "Vendor Mahal", price: 120, vendorId: 2, vendorProductId: 20 },
      { name: "Vendor Baru", price: 0, vendorId: 3 },
    ])
  })

  it("puts an unpriced link after the priced links", () => {
    const out = mergeVendorOptions([{ name: "Tanpa Harga", price: 0, vendorId: 5 }, ...linked], [])
    expect(out.map((v) => v.name)).toEqual(["Vendor Murah", "Vendor Mahal", "Tanpa Harga"])
  })
})

describe("withSavedVendors", () => {
  const linked: VendorOption[] = [
    { name: "Vendor Tertaut", price: 90, vendorId: 1, vendorProductId: 10 },
  ]
  const saved: VendorOption = {
    name: "Vendor Tersimpan",
    price: 80,
    vendorId: 2,
    vendorProductId: 20,
  }

  it("keeps the saved link while the product is unchanged", () => {
    expect(withSavedVendors(linked, [saved], true)).toEqual([...linked, saved])
  })

  it("drops the saved link once the product changes, keeping the vendor", () => {
    const out = withSavedVendors(linked, [saved], false)
    expect(out).toEqual([...linked, { name: "Vendor Tersimpan", price: 80, vendorId: 2 }])
    expect(out[1]?.vendorProductId).toBeUndefined()
  })

  it("lets a linked vendor win over the saved copy", () => {
    const stale: VendorOption = {
      name: "Vendor Tertaut",
      price: 70,
      vendorId: 1,
      vendorProductId: 99,
    }
    expect(withSavedVendors(linked, [stale], false)).toEqual(linked)
  })
})

describe("recommendationFields", () => {
  it("fills vendor and both prices from a full recommendation", () => {
    expect(
      recommendationFields({
        kind: "goods",
        itemId: 7,
        offerItemId: 7,
        vendorProductId: 70,
        vendorId: 4,
        vendorName: "Vendor Langganan",
        costPrice: "120000.00",
        sellingPrice: "150000.00",
      }),
    ).toEqual({
      vendorName: "Vendor Langganan",
      vendorId: 4,
      vendorProductId: 70,
      costPrice: "120000",
      sellingPrice: "150000",
    })
  })

  it("leaves the selling price alone for an item never sold", () => {
    expect(
      recommendationFields({
        kind: "goods",
        itemId: 7,
        offerItemId: 7,
        vendorProductId: 70,
        vendorId: 4,
        vendorName: "V",
        costPrice: "50000.00",
      }),
    ).toEqual({ vendorName: "V", vendorId: 4, vendorProductId: 70, costPrice: "50000" })
  })

  it("fills nothing without a vendor or a price", () => {
    expect(recommendationFields({ kind: "goods", itemId: 7, offerItemId: 7 })).toEqual({})
  })
})

describe("recommendationFields with unreadable prices", () => {
  it("leaves a price blank rather than writing NaN", () => {
    expect(
      recommendationFields({
        kind: "goods",
        itemId: 7,
        offerItemId: 7,
        costPrice: "x",
        sellingPrice: "y",
      }),
    ).toEqual({
      costPrice: "",
      sellingPrice: "",
    })
  })
})

describe("applyUntouched", () => {
  const base = { vendorName: "", costPrice: "", sellingPrice: "" }
  const form = {
    requestedImpa: "",
    requestedName: "A",
    impaCode: "",
    name: "A",
    qty: "1",
    unit: "PCS",
    vendorName: "",
    costPrice: "",
    sellingPrice: "",
  }
  const fields = {
    vendorName: "Vendor Rekomendasi",
    vendorId: 4,
    vendorProductId: 40,
    costPrice: "100",
    sellingPrice: "150",
  }

  it("fills every field the user has not touched since the pick", () => {
    const out = applyUntouched(form, base, fields)
    expect(out.form).toMatchObject(fields)
    expect(out.applied).toEqual({ cost: true, selling: true })
  })

  it("keeps a vendor and prices the user set before the recommendation arrived", () => {
    const typed = {
      ...form,
      vendorName: "Vendor Pilihan",
      vendorId: 9,
      costPrice: "90",
      sellingPrice: "140",
    }
    const out = applyUntouched(typed, base, fields)
    expect(out.form).toEqual(typed)
    expect(out.applied).toEqual({ cost: false, selling: false })
  })

  it("fills only what the recommendation knows", () => {
    const out = applyUntouched(form, base, { costPrice: "100" })
    expect([out.form.vendorName, out.form.costPrice, out.form.sellingPrice]).toEqual([
      "",
      "100",
      "",
    ])
    expect(out.applied).toEqual({ cost: true, selling: false })
  })
})

describe("price limit of 6 months", () => {
  it("leaves an expired price empty but keeps the vendor", () => {
    expect(
      recommendationFields({
        kind: "goods",
        itemId: 1,
        offerItemId: 1,
        vendorId: 4,
        vendorName: "PT Lama",
        vendorProductId: 9,
        costExpiredOn: "2026-01-02",
        sellingExpiredOn: "2026-01-03",
      }),
    ).toEqual({
      vendorName: "PT Lama",
      vendorId: 4,
      vendorProductId: 9,
      costPrice: "",
      sellingPrice: "",
    })
  })

  it("marks an expired priced link and drops its price", () => {
    const row = {
      vendorProductId: 9,
      vendorId: 4,
      vendorName: "PT Lama",
      costPrice: "1000.00",
      productUrl: "https://toko.example/a",
      lastQuotedAt: "2026-01-02T03:00:00Z",
      priceExpired: true,
    }
    expect(linkedVendorOption(row)).toEqual({
      name: "PT Lama",
      price: 0,
      vendorId: 4,
      vendorProductId: 9,
      storeUrl: "https://toko.example/a",
      expiredOn: "2026-01-02T03:00:00Z",
    })
    expect(linkedVendorOption({ ...row, priceExpired: false })).toEqual({
      name: "PT Lama",
      price: 1000,
      vendorId: 4,
      vendorProductId: 9,
      storeUrl: "https://toko.example/a",
    })
    // No price is never expired.
    expect(linkedVendorOption({ ...row, costPrice: undefined }).expiredOn).toBeUndefined()
  })

  it("explains the empty field", () => {
    expect(expiredNote("2026-01-02")).toBe(
      "Harga terakhir 02 Jan 2026 sudah lewat 6 bulan. Isi harga baru.",
    )
    expect(expiredNote("")).toBe("Harga terakhir sudah lewat 6 bulan. Isi harga baru.")
  })
})

describe("offer hint", () => {
  it("lists stock per unit", () => {
    expect(stockText(undefined)).toBe("")
    expect(
      stockText([
        { unitId: 1, unitCode: "PCS", qty: "50.000" },
        { unitId: 2, unitCode: "BOX", qty: "2.5" },
      ]),
    ).toBe("50 PCS, 2,5 BOX")
  })

  it("names stock, average and purchase date", () => {
    expect(offerHint(undefined)).toBe("")
    expect(offerHint({ kind: "goods", itemId: 1, offerItemId: 1 })).toBe("")
    // Another price is not that purchase.
    expect(
      offerHint({ kind: "goods", itemId: 1, offerItemId: 1, purchasedOn: "2026-12-03" }, false),
    ).toBe("")
    expect(
      offerHint({
        kind: "goods",
        itemId: 1,
        offerItemId: 1,
        purchasedOn: "2026-12-03",
        stock: [
          { unitId: 1, unitCode: "PCS", qty: "50", avgCost: "10400.00" },
          { unitId: 2, unitCode: "BOX", qty: "1" },
        ],
      }),
    ).toBe("Stok: 50 PCS, rata-rata Rp10.400. Stok: 1 BOX. Harga beli dari pembelian 03 Des 2026.")
  })
})

describe("costWarning", () => {
  const box = { code: "BOX", costs: [32_500] }
  it.each([
    ["nothing typed", 0, [4000], undefined, undefined],
    ["no price to compare", 76_000, [], undefined, undefined],
    ["its own stored price", 4000, [4000], undefined, undefined],
    ["below 3 times", 11_999, [4000], undefined, undefined],
    ["exactly 3 times", 12_000, [4000], undefined, "sekitar Rp4.000 per PCS"],
    ["a third", 4000, [12_000], undefined, "sekitar Rp12.000 per PCS"],
    ["a single outlier cannot mislead", 4200, [4000, 3800, 90_000], undefined, undefined],
    ["the price most vendors charge", 4000, [4000, 4000, 4000, 90_000], undefined, undefined],
    ["an even count", 20_000, [3000, 5000], undefined, "sekitar Rp4.000 per PCS"],
    ["the other unit's price", 32_500, [], box, "sama dengan harga per BOX"],
    ["its own price in this unit", 3000, [], box, undefined],
  ])("%s", (_name, cost, costs, other, want) => {
    const got = costWarning(cost, costs, "PCS", other)
    if (want === undefined) expect(got).toBeUndefined()
    else expect(got).toContain(want)
  })

  it("reads stored prices, a blank price as 0", () => {
    expect(storedCosts(undefined)).toEqual([])
    expect(costWarning(9000, [1000], "")).toBe(
      "Harga yang tercatat sekitar Rp1.000. Pastikan harga dan satuannya benar.",
    )
  })
})
