import { describe, expect, it } from "vitest"
import { unitIndex } from "@/features/units/match"
import type { LineRecommendation, MatchRowResult } from "@/types/api"
import { importedLines, importReview, importSummary, withDoubts } from "./import"
import type { ProductItem } from "./wizard"

function row(i: number, over: Partial<MatchRowResult> = {}): MatchRowResult {
  return {
    index: i,
    requested: { name: `Permintaan ${i}`, impaCode: "", qty: 2, unit: "pcs" },
    confidence: 0,
    source: "NONE",
    ...over,
  }
}

const matched = (i: number, itemId: number): MatchRowResult =>
  row(i, {
    matched: {
      itemId,
      itemName: `Katalog ${itemId}`,
      impaCode: `IM${itemId}`,
      defaultUnitCode: "SET",
      vendorProductId: 900,
      vendorId: 90,
      vendorName: "Vendor Termurah",
      costPrice: "1000",
    },
    confidence: 0.9,
    source: "CATALOG_MATCH",
  })

describe("importedLines", () => {
  const recs: LineRecommendation[] = [
    {
      kind: "goods",
      itemId: 11,
      offerItemId: 11,
      vendorProductId: 501,
      vendorId: 51,
      vendorName: "Vendor Langganan",
      costPrice: "120000.00",
      sellingPrice: "150000.00",
    },
    {
      kind: "goods",
      itemId: 12,
      offerItemId: 12,
      vendorProductId: 502,
      vendorId: 52,
      vendorName: "Vendor B",
      costPrice: "50000.00",
    },
  ]

  it("fills each matched line from its recommendation", () => {
    const [line] = importedLines([matched(0, 11)], recs, 3)
    expect(line).toEqual({
      id: 4,
      itemId: 11,
      vendorId: 51,
      vendorProductId: 501,
      nama: "Katalog 11",
      kodeImpa: "IM11",
      requestedNama: "Permintaan 0",
      requestedKodeImpa: "",
      vendor: "Vendor Langganan",
      jumlah: 2,
      satuan: "SET",
      hargaBeli: 120000,
      kind: "goods",
      hargaJual: 150000,
      checked: false,
    } satisfies ProductItem)
  })

  it("marks a line whose item has stock", () => {
    const stocked = [{ ...recs[1], stock: [{ unitId: 1, unitCode: "PCS", qty: "5" }] }]
    expect(importedLines([matched(0, 12)], stocked, 0)[0].inStock).toBe(true)
    expect(importedLines([matched(0, 12)], recs, 0)[0].inStock).toBeUndefined()
  })

  it("keeps harga jual at 0 for an item never sold", () => {
    const [line] = importedLines([matched(0, 12)], recs, 0)
    expect([line.vendor, line.hargaBeli, line.hargaJual]).toEqual(["Vendor B", 50000, 0])
  })

  it("leaves a matched item with no recommendation unpriced and vendorless", () => {
    const [line] = importedLines([matched(0, 13)], recs, 0)
    expect(line.itemId).toBe(13)
    expect([line.vendor, line.vendorId, line.vendorProductId]).toEqual(["", undefined, undefined])
    expect([line.hargaBeli, line.hargaJual]).toEqual([null, 0])
  })

  it("keeps an unmatched request as asked and offers nothing", () => {
    const [line] = importedLines(
      [row(0, { requested: { name: "Tali", impaCode: "ab12", qty: 0, unit: "roll" } })],
      recs,
      0,
    )
    expect(line).toMatchObject({
      itemId: undefined,
      nama: "",
      kodeImpa: "",
      requestedNama: "Tali",
      requestedKodeImpa: "AB12",
      satuan: "ROLL",
      jumlah: 0,
      vendor: "",
      hargaBeli: null,
      hargaJual: 0,
    })
  })

  it("prints the unit code an RFQ unit resolves to", () => {
    const index = unitIndex([
      { id: 1, code: "PCS", isActive: true, aliases: ["EA", "PIECES"] },
      { id: 2, code: "RLS", isActive: true, aliases: ["ROLL"] },
    ])
    const units = ["pcs.", "Pieces", "EA", "roll", "drum"]
    const lines = importedLines(
      units.map((unit, i) => row(i, { requested: { name: "Tali", impaCode: "", qty: 1, unit } })),
      recs,
      0,
      index,
    )
    expect(lines.map((l) => l.satuan)).toEqual(["PCS", "PCS", "PCS", "RLS", "DRUM"])
  })
})

describe("importSummary", () => {
  const history = (i: number, itemId: number): MatchRowResult => ({
    ...matched(i, itemId),
    source: "HISTORY",
  })
  const check = (i: number, itemId: number): MatchRowResult => ({
    ...matched(i, itemId),
    review: "Nama offer hanya mirip dengan request. Periksa lagi sebelum dikirim.",
  })
  const filled: LineRecommendation = {
    kind: "goods",
    itemId: 11,
    offerItemId: 11,
    vendorProductId: 1,
    vendorId: 1,
    vendorName: "V",
    costPrice: "1",
    sellingPrice: "2",
  }

  it("puts every row in one group and says what still needs work", () => {
    const added: MatchRowResult = { ...matched(4, 14), source: "CREATED" }
    const rows = [history(0, 11), matched(1, 12), check(2, 13), row(3), added]
    expect(importSummary(importedLines(rows, [filled], 0), rows, 0, true, true)).toBe(
      "5 produk diimpor: 1 dari quotation sebelumnya, 1 cocok dengan katalog, 1 ditambahkan ke katalog, " +
        "1 perlu dicek, 1 belum dikenali. 1 terisi otomatis. 4 perlu dilengkapi sebelum dikirim. " +
        "Produk baru belum punya vendor dan harga. Lengkapi lewat tombol Ubah. " +
        "Produk yang belum dikenali tetap memakai nama dari berkas. Pilih offer lewat tombol Ubah.",
    )
  })

  it("counts repeated requests as one new product", () => {
    const added = (i: number, itemId: number): MatchRowResult => ({
      ...matched(i, itemId),
      source: "CREATED",
    })
    const rows = [added(0, 21), added(1, 21), added(2, 22)]
    expect(importSummary(importedLines(rows, [], 0), rows, 0, true, true)).toContain(
      "3 ditambahkan ke katalog sebagai 2 produk baru, ",
    )
  })

  it("says when every line is filled", () => {
    const rows = [matched(0, 11)]
    expect(importSummary(importedLines(rows, [filled], 0), rows, 0, true, true)).toBe(
      "1 produk diimpor: 0 dari quotation sebelumnya, 1 cocok dengan katalog, 0 ditambahkan ke katalog, " +
        "0 perlu dicek, 0 belum dikenali. Semua terisi otomatis.",
    )
  })

  it("leaves harga jual out for a role that sets no price", () => {
    const rows = [matched(0, 11)]
    const { sellingPrice: _, ...costOnly } = filled
    const lines = importedLines(rows, [costOnly], 0)
    expect(importSummary(lines, rows, 0)).toContain("1 perlu dilengkapi")
    expect(importSummary(lines, rows, 0, false)).toContain("Semua terisi otomatis.")
  })

  it("adds the lines whose unit is unknown", () => {
    const rows = [matched(0, 11)]
    expect(importSummary(importedLines(rows, [filled], 0), rows, 1)).toContain(
      "Semua terisi otomatis. 1 produk perlu satuan yang dikenal. Pilih satuannya lewat tombol Ubah.",
    )
  })
})

describe("importReview", () => {
  it("names each line to check by its place in the whole list", () => {
    const rows = [
      matched(0, 11),
      row(1, {
        ...matched(1, 12),
        review: "Angka 6205 di request tidak ada di nama offer. Periksa lagi sebelum dikirim.",
      }),
      row(2),
    ]
    const lines = importedLines(rows, [], 7)
    expect(importReview(lines, rows, 5)).toEqual([
      {
        id: 9,
        position: 7,
        name: "Permintaan 1",
        problems: [
          "ditawarkan Katalog 12. Angka 6205 di request tidak ada di nama offer. Periksa lagi sebelum dikirim.",
        ],
      },
    ])
  })
})

describe("quotation import", () => {
  const unknown = (i: number): MatchRowResult => row(i, { newName: `Baru ${i}` })

  it("starts every line unchecked and keeps the name to create", () => {
    const lines = importedLines([matched(0, 11), unknown(1)], [], 0)
    expect(lines.map((l) => l.checked)).toEqual([false, false])
    expect(lines.map((l) => l.newName)).toEqual([undefined, "Baru 1"])
  })

  it("adds nothing to the catalog and asks for Sudah Dicek", () => {
    const rows = [matched(0, 11), unknown(1)]
    expect(importSummary(importedLines(rows, [], 0), rows, 0)).toBe(
      "2 produk diimpor: 0 dari quotation sebelumnya, 1 cocok dengan katalog, 0 perlu dicek, " +
        "1 belum ada di katalog. 0 terisi otomatis. 2 perlu dilengkapi sebelum dikirim. " +
        "Produk yang belum ada di katalog tetap memakai nama dari berkas. Pilih atau buat produknya lewat tombol Ubah. " +
        "Tandai setiap produk Sudah Dicek sebelum quotation dikirim.",
    )
  })

  it("says only the check when every row matched", () => {
    const rows = [matched(0, 11)]
    expect(
      importSummary(
        importedLines(
          rows,
          [
            {
              kind: "goods",
              itemId: 11,
              offerItemId: 11,
              vendorId: 1,
              vendorName: "V",
              costPrice: "1",
            },
          ],
          0,
        ),
        rows,
        0,
        false,
      ),
    ).toContain("0 belum ada di katalog. Semua terisi otomatis. Tandai setiap produk Sudah Dicek")
  })
})

describe("withDoubts", () => {
  const units = unitIndex(
    ["PCS", "SET"].map((code, i) => ({ id: i + 1, code, aliases: [], isActive: true })),
  )
  const rec = { kind: "goods", itemId: 11, offerItemId: 11, costPrice: "3000", usualCost: "32500" }
  const asked = (unit: string): MatchRowResult => {
    const r = matched(0, 11)
    return { ...r, requested: { ...r.requested, unit } }
  }

  it("names another unit and an odd price, the line unchanged", () => {
    const [got] = withDoubts([{ ...asked("PCS"), review: "Nama mirip." }], [rec], units)
    expect(got.review).toBe(
      "Nama mirip. Klien minta satuan PCS, produk ini SET. " +
        "Harga yang tercatat sekitar Rp32.500 per SET. Pastikan harga dan satuannya benar.",
    )
    expect(importedLines([got], [rec], 0, units)[0].satuan).toBe("SET")
  })

  it.each(["SET", "", "entah"])("stays quiet for unit %j", (unit) => {
    const row = asked(unit)
    expect(withDoubts([row, { ...row, matched: undefined }], [], units)).toEqual([
      row,
      { ...row, matched: undefined },
    ])
  })
})
