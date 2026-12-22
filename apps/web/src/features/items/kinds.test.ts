import { describe, expect, it } from "vitest"
import { ITEM_KINDS } from "@/features/items/helpers"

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
