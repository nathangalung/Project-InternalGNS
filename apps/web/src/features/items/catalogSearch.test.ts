import { describe, expect, it } from "vitest"
import type { ItemSearchHit, ItemSearchTier } from "@/types/api"
import { catalogRowsFromHits, catalogSource } from "./catalogSearch"

// Hit fixture builder.
function hit(id: number, defaultUnitId?: number, tier: ItemSearchTier = "ITEM_AUTO") {
  return {
    id,
    name: `Item ${id}`,
    impaCode: String(100000 + id),
    defaultUnitId,
    isActive: id % 2 === 0,
    score: 0.9,
    tier,
    tiers: [tier],
  } satisfies ItemSearchHit
}

describe("catalogRowsFromHits", () => {
  it("keeps only table fields", () => {
    const withImage = { ...hit(1, 7), imageObjectKey: "items/1/a.webp" }
    expect(catalogRowsFromHits([withImage, hit(2)])).toEqual([
      {
        id: 1,
        name: "Item 1",
        impaCode: "100001",
        defaultUnitId: 7,
        isActive: false,
        imageObjectKey: "items/1/a.webp",
      },
      {
        id: 2,
        name: "Item 2",
        impaCode: "100002",
        defaultUnitId: undefined,
        isActive: true,
        imageObjectKey: undefined,
      },
    ])
  })
})

describe("catalogSource", () => {
  it.each([
    ["no term", "", "", "list"],
    ["first keystroke", "a", "", "pending"],
    ["term settled", "a", "a", "search"],
    ["term cleared", "", "a", "pending"],
    ["term refined", "ab", "a", "search"],
    ["blank input", "   ", "", "list"],
  ] as const)("%s", (_name, live, debounced, want) => {
    expect(catalogSource(live, debounced)).toBe(want)
  })
})
