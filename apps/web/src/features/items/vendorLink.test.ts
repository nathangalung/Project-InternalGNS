import { describe, expect, it } from "vitest"
import { findVendorByName, storeLinkBody } from "./vendorLink"

describe("storeLinkBody", () => {
  it.each<[string, string, string | undefined, string | null | undefined]>([
    ["a new link, trimmed", "  https://toko.example/a ", undefined, "https://toko.example/a"],
    [
      "a changed link",
      "https://toko.example/b",
      "https://toko.example/a",
      "https://toko.example/b",
    ],
    ["a cleared link", "   ", "https://toko.example/a", null],
    ["nothing typed and none stored", "", undefined, undefined],
    ["the stored link again", " https://toko.example/a", "https://toko.example/a", undefined],
  ])("%s", (_name, typed, stored, want) => {
    expect(storeLinkBody(typed, stored)).toBe(want)
  })
})

describe("findVendorByName", () => {
  const rows = [
    { id: 1, name: "PT Sinar Jaya" },
    { id: 2, name: "Toko Abadi " },
  ]

  it.each([
    ["exact", "PT Sinar Jaya", 1],
    ["case and spaces", "  pt sinar JAYA ", 1],
    ["trailing stored space", "toko abadi", 2],
    ["prefix only", "PT Sinar", undefined],
    ["blank", "  ", undefined],
  ])("%s", (_name, query, want) => {
    expect(findVendorByName(rows, query)?.id).toBe(want)
  })
})
