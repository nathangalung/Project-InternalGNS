import { describe, expect, it } from "vitest"
import { copyNote, copyRow, matchedCatalog } from "./copyOffer"

describe("copyRow", () => {
  it.each([
    {
      title: "the code and the name stay apart",
      impaCode: "790268",
      name: "LAMPU LED 12W",
      want: { impaCode: "790268", name: "LAMPU LED 12W", qty: 4, unit: "PCS" },
    },
    {
      title: "a marked code is sent as its 6 digits",
      impaCode: " IMPA 790268 ",
      name: "LAMPU LED 12W",
      want: { impaCode: "790268", name: "LAMPU LED 12W", qty: 4, unit: "PCS" },
    },
    {
      title: "no code is matched by name",
      impaCode: "-",
      name: "  Oil seal 115-130-12 ",
      want: { impaCode: "", name: "Oil seal 115-130-12", qty: 4, unit: "PCS" },
    },
  ])("$title", ({ impaCode, name, want }) => {
    expect(copyRow(impaCode, name, "4", "PCS")).toEqual(want)
  })

  it("an unreadable quantity is 0", () => {
    expect(copyRow("", "Tali", "x", "").qty).toBe(0)
  })
})

describe("matchedCatalog", () => {
  it("keeps the id, code, name and unit", () => {
    expect(
      matchedCatalog({ itemId: 9, itemName: "TALI", impaCode: "123456", defaultUnitId: 3 }),
    ).toEqual({ id: 9, impaCode: "123456", name: "TALI", defaultUnitId: 3 })
  })

  it("an item without a code keeps it empty", () => {
    expect(matchedCatalog({ itemId: 9, itemName: "TALI" }).impaCode).toBe("")
  })
})

describe("copyNote", () => {
  it.each([
    { source: "IMPA_EXACT", want: "Memakai produk katalog yang sama." },
    { source: "LEARNED_EXACT", want: "Memakai produk katalog yang sama." },
    {
      source: "CATALOG_MATCH",
      want: "Memakai produk katalog yang paling mirip. Periksa sebelum disimpan.",
    },
    {
      source: "HISTORY",
      want: "Memakai produk yang pernah ditawarkan untuk permintaan yang sama.",
    },
  ])("$source", ({ source, want }) => {
    expect(copyNote(source)).toBe(want)
  })

  it("names the doubt first", () => {
    expect(copyNote("HISTORY", "Teks request sedikit berbeda.")).toBe(
      "Teks request sedikit berbeda.",
    )
  })
})
