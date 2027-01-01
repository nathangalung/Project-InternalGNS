import { describe, expect, it } from "vitest"
import { ITEM_KINDS } from "@/features/items/itemKinds"
import { costMissing, storedCost } from "./itemKinds"

type KindTable = {
  default: string
  kinds: { value: string; label: string }[]
}

// The API's kind table, read by glob.
const tables = import.meta.glob<KindTable>(
  "../../../../api/internal/items/testdata/item_kinds.json",
  {
    eager: true,
    import: "default",
  },
)
const table = Object.values(tables)[0]

describe("shared item kind table", () => {
  it("is found", () => {
    expect(Object.keys(tables)).toHaveLength(1)
  })

  it("lists the same kinds and labels in order", () => {
    expect(ITEM_KINDS.map((k) => ({ value: k.value, label: k.label }))).toEqual(
      table.kinds.map((k) => ({ value: k.value, label: k.label })),
    )
  })

  it("starts the form on the default", () => {
    expect(ITEM_KINDS[0].value).toBe(table.default)
  })
})

describe("costMissing", () => {
  it.each<[string, number | null, string | undefined, boolean]>([
    ["a blank delivery", null, "delivery", true],
    ["a free delivery", 0, "delivery", false],
    ["a free service", 0, "service", true],
    ["a free goods item", 0, "goods", true],
    ["cost 0 with no product", 0, undefined, true],
    ["a negative delivery", -1, "delivery", true],
    ["a priced goods item", 5, "goods", false],
  ])("%s", (_name, cost, kind, want) => {
    expect(costMissing(cost, kind)).toBe(want)
  })

  it("reads a refused stored 0 as blank", () => {
    expect(storedCost("0.00", "goods")).toBeNull()
    expect(storedCost("0.00", "delivery")).toBe(0)
    expect(storedCost(undefined, "delivery")).toBeNull()
    expect(storedCost("", "delivery")).toBeNull()
    expect(storedCost("x", "goods")).toBeNull()
    expect(storedCost("12.50", "goods")).toBe(12.5)
  })
})
