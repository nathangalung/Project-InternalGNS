import { describe, expect, it } from "vitest"
import type { ProductRow } from "@/features/quotations/types"
import { ApiError } from "@/lib/api-client"
import { problem } from "@/test/problem"
import type { ProblemDetail } from "@/types/api"
import {
  anyUnchecked,
  belowCostLines,
  countInvalidQty,
  describeLine,
  isLineComplete,
  isValidQty,
  lineGaps,
  linesToComplete,
  offerDiffers,
  PO_QTY_ERROR,
  parseQty,
  QTY_ERROR,
  qtyErrorIndexes,
  qtyErrorsById,
  qtyIssue,
  requestDiffers,
  requestedCode,
  type StoredLine,
  storedLineGaps,
} from "./lines"
import type { ProductItem } from "./wizard"

describe("parseQty value", () => {
  it("keeps 0 and negatives so they can be flagged", () => {
    expect(parseQty("0")).toBe(0)
    expect(parseQty("-2")).toBe(-2)
    expect(parseQty("2.5")).toBe(2.5)
  })

  it("turns junk into 0", () => {
    expect(parseQty("abc")).toBe(0)
    expect(parseQty(undefined)).toBe(0)
  })
})

describe("isValidQty rule", () => {
  it("accepts only above 0", () => {
    expect([0, -1, 0.5, 3].map(isValidQty)).toEqual([false, false, true, true])
  })

  it("counts the bad lines", () => {
    expect(countInvalidQty([{ qty: 1 }, { qty: 0 }, { qty: -3 }])).toBe(2)
  })

  it("counts only negatives on a PO", () => {
    expect(countInvalidQty([{ qty: 1 }, { qty: 0 }, { qty: -3 }], true)).toBe(1)
  })
})

describe("qtyIssue rule", () => {
  // Only PO lines may stay at 0.
  it.each<[number, boolean, string | undefined]>([
    [3, false, undefined],
    [0, false, QTY_ERROR],
    [-1, false, QTY_ERROR],
    [3, true, undefined],
    [0, true, undefined],
    [-1, true, PO_QTY_ERROR],
    [Number.NaN, true, PO_QTY_ERROR],
  ])("qty %d, 0 allowed %s", (qty, allow0, want) => {
    expect(qtyIssue(qty, allow0)).toBe(want)
  })
})

describe("qtyErrorIndexes mapping", () => {
  const err = new ApiError(
    422,
    problem(422, {
      fields: {
        "items[2].qty": "Jumlah harus berupa angka lebih dari 0.",
        "items[0].sellingPrice": "x",
        status: "y",
      },
    }),
    "x",
  )

  it("reads indexed qty keys only", () => {
    expect([...qtyErrorIndexes(err)]).toEqual([[2, "Jumlah harus berupa angka lebih dari 0."]])
  })

  it("maps indexes to card ids", () => {
    const lines = [{ id: 10 }, { id: 11 }, { id: 12 }]
    expect(qtyErrorsById(lines, qtyErrorIndexes(err))).toEqual({
      12: "Jumlah harus berupa angka lebih dari 0.",
    })
  })

  it("ignores non-422 errors", () => {
    expect(qtyErrorIndexes(new Error("x")).size).toBe(0)
    expect(
      qtyErrorIndexes(new ApiError(409, problem(409, { fields: { "items[0].qty": "x" } }), "x"))
        .size,
    ).toBe(0)
  })
})

describe("request code and difference", () => {
  const base = { name: "Rope", impaCode: "222", requestedName: "Rope", requestedImpa: "" }
  const cases: {
    name: string
    line: Parameters<typeof requestedCode>[0]
    code: string
    differs: boolean
  }[] = [
    {
      name: "catalog offer, code-less request",
      line: { ...base, itemId: 5 },
      code: "",
      differs: false,
    },
    {
      name: "catalog offer, other request code",
      line: { ...base, itemId: 5, requestedImpa: "111" },
      code: "111",
      differs: true,
    },
    {
      name: "catalog offer, same request code",
      line: { ...base, itemId: 5, requestedImpa: "222" },
      code: "222",
      differs: false,
    },
    { name: "free-text offer rides on the request", line: base, code: "222", differs: false },
    {
      name: "request names another product",
      line: { ...base, itemId: 5, requestedName: "Tali" },
      code: "",
      differs: true,
    },
    {
      name: "nothing offered yet",
      line: { ...base, name: "", impaCode: "", requestedName: "Tali", requestedImpa: "222" },
      code: "222",
      differs: false,
    },
    {
      name: "a request without a name reads as the offer",
      line: { ...base, itemId: 5, requestedName: "" },
      code: "",
      differs: false,
    },
  ]

  for (const c of cases) {
    it(c.name, () => {
      expect(requestedCode(c.line)).toBe(c.code)
      expect(requestDiffers(c.line)).toBe(c.differs)
    })
  }
})

describe("qtyErrorIndexes odd 422 bodies", () => {
  it.each<[string, ProblemDetail | null]>([
    ["no body", null],
    ["no fields", problem(422, { detail: "Validasi gagal." })],
  ])("finds no line for %s", (_name, body) => {
    expect(qtyErrorIndexes(new ApiError(422, body, "x")).size).toBe(0)
  })

  it("drops an index past the last card", () => {
    const byIndex = new Map([[5, "Jumlah harus lebih dari 0."]])
    expect(qtyErrorsById([{ id: 1 }], byIndex)).toEqual({})
  })
})

describe("line completeness", () => {
  const base: ProductItem = {
    id: 1,
    itemId: 3,
    vendorProductId: 7,
    name: "A",
    impaCode: "",
    requestedName: "A",
    requestedImpa: "",
    vendor: "V",
    qty: 1,
    unit: "PCS",
    costPrice: 10,
    sellingPrice: 20,
  }

  it.each<[string, Partial<ProductItem>, string[]]>([
    ["a complete line", {}, []],
    ["a vendor picked but not linked yet", { vendorProductId: undefined, vendorId: 4 }, []],
    ["no product", { itemId: undefined }, ["produk"]],
    ["no vendor", { vendorProductId: undefined, vendor: "" }, ["vendor"]],
    ["nothing priced", { costPrice: 0, sellingPrice: 0 }, ["harga beli", "harga jual"]],
    ["no offer, nothing priced", { noOffer: true, sellingPrice: 0, costPrice: 0, vendor: "" }, []],
  ])("%s", (_name, over, want) => {
    const line = { ...base, ...over }
    expect(lineGaps(line)).toEqual(want)
    expect(isLineComplete(line)).toBe(want.length === 0)
  })

  it("lists the lines not ready to send by place and name", () => {
    const lines = [
      base,
      { ...base, id: 2, name: "", requestedName: "Kabel", vendorProductId: undefined },
      { ...base, id: 3, name: "", requestedName: "", costPrice: 0 },
      { ...base, id: 4, noOffer: true, costPrice: 0 },
    ]
    expect(linesToComplete(lines)).toEqual([
      { id: 2, position: 2, name: "Kabel", problems: ["vendor"] },
      { id: 3, position: 3, name: "Tanpa nama", problems: ["harga beli"] },
    ])
  })

  it("leaves the selling price to a head for a role that sets no price", () => {
    const line = { ...base, sellingPrice: 0 }
    expect(lineGaps(line, false)).toEqual([])
    expect(isLineComplete(line, false)).toBe(true)
    expect(lineGaps({ ...line, costPrice: 0 }, false)).toEqual(["harga beli"])
  })
})

describe("storedLineGaps counts", () => {
  const done: StoredLine = {
    id: 7,
    requestedName: "Tali Tambang",
    itemType: "product",
    isAvailable: true,
    isChecked: true,
    offeredItemId: 1,
    unitId: 2,
    vendorProductId: 3,
    costPrice: "1000",
    sellingPrice: "1500",
  }
  it.each([
    { name: "a complete line", line: done, want: 0 },
    { name: "no product", line: { ...done, offeredItemId: undefined }, want: 1 },
    { name: "no unit", line: { ...done, unitId: undefined }, want: 1 },
    { name: "no vendor", line: { ...done, vendorProductId: undefined }, want: 1 },
    { name: "no cost", line: { ...done, costPrice: "0" }, want: 1 },
    { name: "no selling price", line: { ...done, sellingPrice: "0" }, want: 1 },
    { name: "not offered", line: { ...done, isAvailable: false, sellingPrice: "0" }, want: 0 },
    {
      name: "a selling price hidden from the viewer",
      line: { ...done, sellingPrice: undefined },
      want: 0,
    },
    {
      name: "the shipping line",
      line: { ...done, itemType: "shipping", offeredItemId: undefined },
      want: 0,
    },
  ])("$name", ({ line, want }) => {
    expect(storedLineGaps([line])).toHaveLength(want)
  })
})

describe("storedLineGaps", () => {
  const done: StoredLine = {
    id: 1,
    requestedName: "Tali Tambang",
    itemType: "product",
    isAvailable: true,
    isChecked: true,
    offeredItemId: 1,
    unitId: 2,
    vendorProductId: 3,
    costPrice: "1000",
    sellingPrice: "1500",
  }

  it("names each line by its place and shown name, with every gap", () => {
    const items: StoredLine[] = [
      { ...done, id: 10, itemType: "shipping" },
      { ...done, id: 11 },
      { ...done, id: 12, isAvailable: false, sellingPrice: "0" },
      {
        ...done,
        id: 13,
        offeredName: "Cat Kapal Merah",
        unitId: undefined,
        vendorProductId: undefined,
        costPrice: undefined,
      },
      { ...done, id: 14, requestedName: "Kabel NYM", offeredItemId: undefined, sellingPrice: "0" },
    ]
    expect(storedLineGaps(items)).toEqual([
      {
        id: 13,
        position: 3,
        name: "Cat Kapal Merah",
        problems: ["satuan", "vendor", "harga beli"],
      },
      { id: 14, position: 4, name: "Kabel NYM", problems: ["produk", "harga jual"] },
    ])
  })

  it("lets only a delivery item cost nothing", () => {
    const free = { ...done, costPrice: "0.00" }
    expect(storedLineGaps([{ ...free, offeredKind: "delivery" }])).toEqual([])
    expect(storedLineGaps([{ ...free, offeredKind: "service" }])[0].problems).toEqual([
      "harga beli",
    ])
  })

  it("reads as a sentence part", () => {
    expect(
      describeLine({ id: 1, position: 2, name: "Tali Tambat", problems: ["vendor", "harga beli"] }),
    ).toBe("Produk 2 (Tali Tambat): vendor, harga beli")
  })
})

describe("belowCostLines", () => {
  const line: StoredLine = {
    id: 1,
    requestedName: "Tali Tambang",
    itemType: "product",
    isAvailable: true,
    isChecked: true,
    offeredItemId: 1,
    unitId: 2,
    vendorProductId: 3,
    costPrice: "1000",
    sellingPrice: "1500",
  }

  it("names priced offered lines below cost by place", () => {
    const items: StoredLine[] = [
      { ...line, id: 10, itemType: "shipping", sellingPrice: "1" },
      { ...line, id: 11 },
      { ...line, id: 12, offeredName: "Cat Kapal", sellingPrice: "900.50" },
      { ...line, id: 13, sellingPrice: "1000" },
      { ...line, id: 14, isAvailable: false, sellingPrice: "0" },
      { ...line, id: 15, requestedName: "Kabel NYM", sellingPrice: "0" },
    ]
    expect(belowCostLines(items)).toEqual([
      { id: 12, position: 2, name: "Cat Kapal", sellingPrice: 900.5, costPrice: 1000 },
    ])
  })

  it.each([
    { name: "no cost shown", hidden: { costPrice: undefined } },
    { name: "no selling price shown", hidden: { sellingPrice: undefined } },
  ])("skips a line with $name", ({ hidden }) => {
    expect(belowCostLines([{ ...line, sellingPrice: "10", ...hidden }])).toEqual([])
  })
})

describe("unchecked lines in the send gaps", () => {
  const base: ProductItem = {
    id: 1,
    itemId: 3,
    vendorProductId: 7,
    name: "A",
    impaCode: "",
    requestedName: "A",
    requestedImpa: "",
    vendor: "V",
    qty: 1,
    unit: "PCS",
    costPrice: 10,
    sellingPrice: 20,
  }

  it("names a wizard line nobody checked, offered or not", () => {
    const lines = [
      { ...base, checked: false },
      { ...base, id: 2, checked: false, noOffer: true },
      { ...base, id: 3, checked: false, costPrice: 0 },
      { ...base, id: 4, checked: true },
    ]
    expect(linesToComplete(lines)).toEqual([
      { id: 1, position: 1, name: "A", problems: ["belum dicek"] },
      { id: 2, position: 2, name: "A", problems: ["belum dicek"] },
      { id: 3, position: 3, name: "A", problems: ["harga beli", "belum dicek"] },
    ])
  })

  it("keeps the line badge to the data gaps", () => {
    expect(lineGaps({ ...base, checked: false })).toEqual([])
  })

  it("names a stored line nobody checked, offered or not", () => {
    const done: StoredLine = {
      id: 1,
      requestedName: "Tali",
      itemType: "product",
      isAvailable: true,
      isChecked: false,
      offeredItemId: 1,
      unitId: 2,
      vendorProductId: 3,
      costPrice: "1000",
      sellingPrice: "1500",
    }
    const items: StoredLine[] = [
      done,
      { ...done, id: 2, isAvailable: false, sellingPrice: "0" },
      { ...done, id: 3, isChecked: true },
      { ...done, id: 4, itemType: "shipping" },
    ]
    expect(storedLineGaps(items)).toEqual([
      { id: 1, position: 1, name: "Tali", problems: ["belum dicek"] },
      { id: 2, position: 2, name: "Tali", problems: ["belum dicek"] },
    ])
  })
})

describe("anyUnchecked notice wording", () => {
  const line = (problems: string[]) => ({ id: 1, position: 1, name: "Tali", problems })
  it.each([
    { lines: [], want: false },
    { lines: [line(["vendor"])], want: false },
    { lines: [line(["vendor"]), line(["harga jual", "belum dicek"])], want: true },
    { lines: [line(["belum dicek"])], want: true },
  ])("$lines.length lines -> $want", ({ lines, want }) => {
    expect(anyUnchecked(lines)).toBe(want)
  })
})

describe("offerDiffers", () => {
  const base: ProductRow = {
    impaCode: "790268",
    name: "LAMPU LED",
    qty: 1,
    unit: "PCS",
    unitPrice: 1,
    unitProfit: 0,
  }
  it.each([
    {
      name: "same code and name",
      over: { requestedImpa: "790268", requestedName: "LAMPU LED" },
      want: false,
    },
    { name: "no request stored", over: {}, want: false },
    { name: "another name", over: { requestedName: "LAMPU TL" }, want: true },
    { name: "another code", over: { requestedImpa: "790269" }, want: true },
    {
      name: "a request without a code differs on name only",
      over: { requestedName: "LAMPU LED" },
      want: false,
    },
  ])("$name", ({ over, want }) => {
    expect(offerDiffers({ ...base, ...over })).toBe(want)
  })
})
