import { describe, expect, it } from "vitest"
import type { ProductAddFormData } from "@/features/items/ProductAdd/helpers"
import { unitIndex } from "@/features/units/match"
import type { StepValue } from "@/lib/format"
import type { QuotationDetail } from "@/types/api"
import {
  countUnknownUnits,
  daysError,
  linesToFix,
  moveLine,
  type ProductItem,
  positionError,
  seedFromDetail,
  termsError,
  termsInput,
  unitIssue,
  upsertProduct,
  validityInput,
  wizardGates,
  wizardSummary,
} from "./wizard"

function product(id: number, over: Partial<ProductItem> = {}): ProductItem {
  return {
    id,
    nama: `Barang ${id}`,
    kodeImpa: "",
    requestedNama: `Barang ${id}`,
    requestedKodeImpa: "",
    vendor: "",
    jumlah: 2,
    satuan: "PCS",
    hargaBeli: 60,
    hargaJual: 100,
    ...over,
  }
}

const ADDRESS = "Jl. Pelabuhan No. 1, Jakarta Utara"

describe("wizardGates", () => {
  const base = {
    shippingAddress: "",
    shippingTime: "",
    jatuhTempo: "",
    berlakuSampai: "",
    productCount: 0,
  }

  it("leaves an empty wizard without content", () => {
    expect(wizardGates(base)).toEqual({
      isAlamatOk: true,
      isWaktuFilled: false,
      isTenggatWaktuFilled: false,
      hasContent: false,
    })
  })

  it("takes a product or a full address as content", () => {
    expect(wizardGates({ ...base, productCount: 1 }).hasContent).toBe(true)
    expect(wizardGates({ ...base, shippingAddress: ADDRESS }).hasContent).toBe(true)
  })

  it("refuses a short address and the days that ride on it", () => {
    const g = wizardGates({ ...base, shippingAddress: "Jl. A", shippingTime: "3" })
    expect(g.isAlamatOk).toBe(false)
    expect(g.isWaktuFilled).toBe(false)
    expect(g.hasContent).toBe(false)
  })

  it("needs both deadline fields", () => {
    expect(wizardGates({ ...base, jatuhTempo: "30" }).isTenggatWaktuFilled).toBe(false)
    expect(
      wizardGates({ ...base, jatuhTempo: "30", berlakuSampai: " 14 " }).isTenggatWaktuFilled,
    ).toBe(true)
  })

  it("reads digits as days and keeps words", () => {
    expect(termsInput(" 030 ")).toBe("30 days")
    expect(termsInput("TRANSFER - CASH")).toBe("TRANSFER - CASH")
    expect(termsInput(" ")).toBeUndefined()
    for (const ok of ["", "1", "365", "14 days after delivery", "Payment in Advance"]) {
      expect(termsError(ok), ok).toBeNull()
    }
    for (const bad of ["0", "-5", "-5 days", "1.5", "366", "--", "0 days", "9999 hari"]) {
      expect(termsError(bad), bad).toBe("Isi jumlah hari dari 1 sampai 365.")
    }
    expect(daysError("30 days")).toBe("Isi jumlah hari dari 1 sampai 365.")
    expect(wizardGates({ ...base, jatuhTempo: "0", berlakuSampai: "14" })).toMatchObject({
      isTenggatWaktuFilled: false,
    })
  })

  it("fills the days once the address is fine", () => {
    expect(wizardGates({ ...base, shippingTime: "3" }).isWaktuFilled).toBe(true)
    expect(wizardGates({ ...base, shippingTime: "  " }).isWaktuFilled).toBe(false)
  })

  it("refuses a blank address the caller requires", () => {
    const g = wizardGates({ ...base, shippingTime: "3", addressRequired: true })
    expect(g.isAlamatOk).toBe(false)
    expect(g.isWaktuFilled).toBe(false)
    expect(
      wizardGates({ ...base, shippingAddress: ADDRESS, addressRequired: true }).isAlamatOk,
    ).toBe(true)
  })
})

describe("wizardSummary", () => {
  it("leaves no-offer lines out of every total", () => {
    const offeredOnly = wizardSummary([product(1)], 10, "")
    const withNoOffer = wizardSummary(
      [product(1), product(2, { noOffer: true, hargaBeli: 30, hargaJual: 50 })],
      10,
      "",
    )
    expect(withNoOffer).toEqual(offeredOnly)
  })

  it("totals the net without PPN", () => {
    const s = wizardSummary([product(1)], 0, "50", false)
    expect(s).toMatchObject({ dpp: 0, ppn: 0, grandTotal: s.subTotal })
  })

  // Total holds shipping, minus discount.
  it("adds up products, discount, shipping and tax", () => {
    const s = wizardSummary(
      [product(1), product(2, { jumlah: 1, hargaBeli: 30, hargaJual: 50 })],
      10,
      "12000",
    )
    expect(s).toEqual({
      totalHargaBeli: 150,
      productGross: 250,
      total: 12250,
      nominalDiskon: 25,
      discounts: [{ label: "Diskon Produk 10%", amount: 25 }],
      subTotal: 12225,
      dpp: 11206.25,
      ppn: 1344.75,
      grandTotal: 13569.75,
      profit: 75,
    })
  })

  it.each([
    ["taxed", true, { dpp: 155833.33, ppn: 18700, grandTotal: 188700 }],
    ["untaxed", false, { dpp: 110000, ppn: 13200, grandTotal: 183200 }],
  ])("bills %s shipping as the server does", (_, shippingPpn, want) => {
    const s = wizardSummary(
      [product(1, { jumlah: 1, hargaJual: 120000 })],
      0,
      "50000",
      true,
      shippingPpn,
    )
    expect(s).toMatchObject({ total: 170000, subTotal: 170000, ...want })
  })

  it("discounts and taxes per line, as the server stores it", () => {
    const s = wizardSummary(
      [
        product(1, { jumlah: 1, hargaJual: 333.33 }),
        product(2, { jumlah: 3, hargaJual: 0.97 }),
        product(3, { jumlah: 7, hargaJual: 1234.57 }),
      ],
      2.5,
      "100.01",
    )
    expect(s).toMatchObject({
      total: 9078.24,
      nominalDiskon: 224.45,
      subTotal: 8853.79,
      dpp: 8115.98,
      ppn: 973.91,
      grandTotal: 9827.7,
    })
  })

  it("has no profit without products and reads a blank cost as 0", () => {
    const s = wizardSummary([], 0, "")
    expect(s.profit).toBe(0)
    expect(s.total).toBe(0)
    expect(s.grandTotal).toBe(0)
  })
})

const form: ProductAddFormData = {
  requestedKodeImpa: "",
  requestedNama: "",
  kodeImpa: "232001",
  nama: "LAMP LED",
  jumlahProduk: "3",
  satuan: "PCS",
  namaVendor: "CV Laut",
  hargaBeli: "70",
  hargaJual: "120",
  itemId: 9,
  vendorId: 4,
  vendorProductId: 5,
}

describe("upsertProduct", () => {
  it("appends a new line after the highest id", () => {
    const out = upsertProduct([product(1), product(4)], null, form)
    expect(out).toHaveLength(3)
    expect(out[2]).toEqual({
      id: 5,
      itemId: 9,
      requestedItemId: undefined,
      vendorId: 4,
      vendorProductId: 5,
      nama: "LAMP LED",
      kodeImpa: "232001",
      requestedNama: "LAMP LED",
      requestedKodeImpa: "",
      vendor: "CV Laut",
      jumlah: 3,
      satuan: "PCS",
      hargaBeli: 70,
      hargaJual: 120,
    })
  })

  it("starts at 1 and reads bad prices as 0", () => {
    const out = upsertProduct([], null, { ...form, hargaBeli: "x", hargaJual: "" })
    expect(out[0]).toMatchObject({ id: 1, hargaBeli: 0, hargaJual: 0 })
  })

  // Money input hands back plain decimals.
  it("keeps the sen and the typed link", () => {
    const link = "https://toko.example/lampu"
    const out = upsertProduct([], null, {
      ...form,
      hargaBeli: "200000",
      hargaJual: "250000.50",
      productUrl: link,
    })
    expect(out[0]).toMatchObject({ hargaBeli: 200000, hargaJual: 250000.5, productUrl: link })
  })

  it("keeps the requested name and code when given", () => {
    const out = upsertProduct([], null, {
      ...form,
      requestedKodeImpa: "IMPA 111111",
      requestedNama: " BOLT ",
    })
    expect(out[0]).toMatchObject({ requestedNama: "BOLT", requestedKodeImpa: "111111" })
  })

  it("replaces the edited line in place", () => {
    const lines = [product(1), product(2)]
    const out = upsertProduct(lines, lines[0], form)
    expect(out.map((p) => p.id)).toEqual([1, 2])
    expect(out[0]).toMatchObject({ id: 1, nama: "LAMP LED", jumlah: 3 })
    expect(out[1]).toBe(lines[1])
  })

  it("drops the stock hint when the product changes", () => {
    const lines = [
      product(1, { itemId: 5, inStock: true }),
      product(2, { itemId: 9, inStock: true }),
    ]
    expect(upsertProduct(lines, lines[0], form)[0].inStock).toBeUndefined()
    expect(upsertProduct(lines, lines[1], form)[1].inStock).toBe(true)
  })
})

describe("units", () => {
  const index = unitIndex([
    { id: 1, code: "PCS", isActive: true, aliases: ["EA", "PC", "PIECES"] },
    { id: 2, code: "SET", isActive: true, aliases: [] },
    { id: 3, code: "RLS", isActive: true, aliases: ["ROLL"] },
    { id: 4, code: "OTH", isActive: false, aliases: [] },
  ])

  it("counts lines whose unit is not a known code or alias, whatever its case", () => {
    const lines = [
      product(1, { satuan: "pcs" }),
      product(2, { satuan: "BOX" }),
      product(3, { satuan: "" }),
      product(4, { satuan: "set" }),
      product(5, { satuan: "Pieces" }),
    ]
    expect(countUnknownUnits(lines, index)).toBe(2)
    expect(countUnknownUnits([product(1, { satuan: "PCS" })], index)).toBe(0)
  })

  it.each([
    ["a known code", "Pcs", null],
    ["a padded known code", " PCS ", null],
    ["a code with a dot", "pcs.", null],
    ["an alias", "Pieces", null],
    ["a short alias", "EA", null],
    ["an alias in lower case", "roll", null],
    ["an unknown unit", "drum", 'Satuan "drum" tidak dikenal.'],
    ["a blank unit", "  ", "Satuan belum diisi."],
    ["a retired unit", "oth", "Satuan OTH sudah tidak dipakai."],
  ])("explains %s", (_name, satuan, want) => {
    expect(unitIssue(satuan, index)).toBe(want)
  })

  it("lists the lines a save refuses by place and name", () => {
    const lines = [
      product(1, { satuan: "pcs", jumlah: 2 }),
      product(2, { satuan: "drum" }),
      product(3, { satuan: "PCS", jumlah: 0 }),
      product(4, { satuan: "oth", jumlah: 0 }),
    ]
    expect(linesToFix(lines, index)).toEqual([
      { id: 2, position: 2, name: "Barang 2", problems: ["satuan"] },
      { id: 3, position: 3, name: "Barang 3", problems: ["jumlah"] },
      { id: 4, position: 4, name: "Barang 4", problems: ["jumlah", "satuan"] },
    ])
    expect(linesToFix([product(5, { satuan: "PCS", jumlah: 0 })], index, true)).toEqual([])
    expect(
      linesToFix(
        [
          product(6, { nama: "", requestedNama: "Kabel", satuan: "drum" }),
          product(7, { nama: "", requestedNama: "", satuan: "drum" }),
        ],
        index,
      ).map((l) => l.name),
    ).toEqual(["Kabel", "Tanpa nama"])
  })
})

describe("seedFromDetail", () => {
  const detail = {
    companyClientId: 3,
    contactId: 8,
    discountPct: "12.50",
    validityDays: 14,
    paymentTerms: "30 days",
    clientRefNo: "V-26-2405-002-E",
    ppnEnabled: false,
    shippingPpn: false,
    items: [
      {
        id: 11,
        itemType: "product",
        requestedName: "Tali",
        qty: "2",
        unitId: 1,
        sellingPrice: "100",
      },
      { id: 12, itemType: "product", requestedName: "Baut", qty: "1", sellingPrice: "50" },
      {
        id: 13,
        itemType: "shipping",
        requestedName: "SHIPPING",
        qty: "1",
        sellingPrice: "75000",
        shipDestination: "Dermaga 3",
        shippingDays: 5,
      },
    ],
  } as unknown as QuotationDetail

  it("seeds and saves any stored terms unchanged", () => {
    for (const paymentTerms of ["30 days", "TRANSFER - CASH", "14 days after delivery"]) {
      const { jatuhTempo } = seedFromDetail({ ...detail, paymentTerms }, new Map())
      expect(termsInput(jatuhTempo)).toBe(paymentTerms)
    }
  })

  it("seeds every step from the stored quotation", () => {
    const s = seedFromDetail(detail, new Map([[1, "PCS"]]))
    expect(s).toMatchObject({
      selectedClient: "3",
      selectedContactId: 8,
      discountPct: 12.5,
      shippingAddress: "Dermaga 3",
      shippingTime: "5",
      shippingCost: "75000",
      berlakuSampai: "14",
      jatuhTempo: "30",
      clientRefNo: "V-26-2405-002-E",
      ppnEnabled: false,
      shippingPpn: false,
    })
    expect(s.products.map((p) => [p.id, p.satuan])).toEqual([
      [11, "PCS"],
      [12, ""],
    ])
  })

  it("leaves blanks for a quotation without shipping or terms", () => {
    const bare = {
      ...detail,
      contactId: 0,
      discountPct: "x",
      validityDays: undefined,
      paymentTerms: undefined,
      clientRefNo: undefined,
      items: [],
    } as unknown as QuotationDetail
    expect(seedFromDetail(bare, new Map())).toEqual({
      selectedClient: "3",
      selectedContactId: undefined,
      discountPct: 0,
      discountSteps: null,
      products: [],
      shippingAddress: "",
      shippingTime: "",
      shippingCost: "",
      berlakuSampai: "",
      jatuhTempo: "",
      clientRefNo: "",
      ppnEnabled: false,
      shippingPpn: false,
    })
  })

  it("seeds stored steps", () => {
    const steps = {
      ...detail,
      discountPct: "0.00",
      discountSteps: [
        { kind: "pct", value: "5.00", amount: "5000.00" },
        { kind: "nominal", value: "25000.50", amount: "25000.50" },
      ],
    } as QuotationDetail
    expect(seedFromDetail(steps, new Map())).toMatchObject({
      discountPct: 0,
      discountSteps: [
        { kind: "pct", value: 5 },
        { kind: "nominal", value: 25000.5 },
      ],
    })
  })
})

describe("validityInput", () => {
  // Zero is sent, never dropped.
  it.each([
    ["", undefined],
    ["  ", undefined],
    [" 14 ", 14],
    ["0", 0],
    ["-2", -2],
  ])("%j is %s", (typed, want) => {
    expect(validityInput(typed)).toBe(want)
  })
})

// Same sen as the Go test.
describe("wizardSummary discount steps", () => {
  const lines = [
    product(1, { jumlah: 1.5, hargaJual: 3333.33 }),
    product(2, { jumlah: 2, hargaJual: 2500 }),
    product(3, { jumlah: 1, hargaJual: 9999, noOffer: true }),
  ]
  const tenThenNominal: StepValue[] = [
    { kind: "pct", value: 10 },
    { kind: "nominal", value: 100.01 },
  ]

  it("spreads the steps as the server stores them", () => {
    const s = wizardSummary(lines, 0, "100000", true, true, tenThenNominal)
    expect(s).toMatchObject({
      productGross: 10000,
      nominalDiskon: 1100.01,
      subTotal: 108899.99,
      dpp: 99825,
      ppn: 11979,
      grandTotal: 120878.99,
      discounts: [
        { label: "Diskon Produk 10%", amount: 1000 },
        { label: "Diskon Produk", amount: 100.01 },
      ],
    })
  })

  it("ignores the percent in steps mode", () => {
    expect(wizardSummary(lines, 50, "100000", true, true, tenThenNominal)).toEqual(
      wizardSummary(lines, 0, "100000", true, true, tenThenNominal),
    )
  })

  it("shows one percent row in percent mode", () => {
    expect(wizardSummary(lines, 10, "").discounts).toEqual([
      { label: "Diskon Produk 10%", amount: 1000 },
    ])
    expect(wizardSummary(lines, 0, "").discounts).toEqual([])
  })

  // Server refuses, preview caps.
  it("caps steps above the product gross", () => {
    const s = wizardSummary(lines, 0, "", true, true, [{ kind: "nominal", value: 20000 }])
    expect(s).toMatchObject({ nominalDiskon: 10000, subTotal: 0 })
  })
})

describe("line order", () => {
  const ids = (ps: { id: number }[]) => ps.map((p) => p.id)
  const lines = [product(1), product(2), product(3)]

  it("inserts above the named line, else appends", () => {
    expect(ids(upsertProduct(lines, null, form, 2))).toEqual([1, 4, 2, 3])
    expect(ids(upsertProduct(lines, null, form, 99))).toEqual([1, 2, 3, 4])
  })

  it.each([
    [3, 1, [3, 1, 2]],
    [1, 3, [2, 3, 1]],
    [2, 2, [1, 2, 3]],
    [9, 1, [1, 2, 3]],
  ])("moves %i to number %i", (id, to, want) => {
    expect(ids(moveLine(lines, id, to))).toEqual(want)
  })

  it.each(["", "0", "4", "1.5", "x"])("refuses %j of 3", (typed) => {
    expect(positionError(typed, 3)).toBe("Nomor harus antara 1 dan 3.")
  })

  it("takes 1 to the last number", () => {
    expect(positionError("1", 3)).toBeNull()
    expect(positionError("3", 3)).toBeNull()
  })

  it("trims the note, blank clears, absent keeps", () => {
    const note = (internalNote?: string) =>
      upsertProduct(lines, null, { ...form, internalNote })[3].internalNote
    expect(note(" cek ")).toBe("cek")
    expect(note("")).toBe("")
    expect(note()).toBeUndefined()
  })
})
