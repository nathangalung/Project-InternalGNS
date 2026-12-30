import { describe, expect, it } from "vitest"
import { keepOthers } from "./record-form"

describe("keepOthers", () => {
  const start = { address: "Jl. Lama", phone: "0811", active: true }
  it("keeps a change saved by someone else meanwhile", () => {
    const typed = { ...start, phone: "0822" }
    const now = { ...start, address: "Jl. Baru", active: false }
    expect(keepOthers(start, typed, now)).toEqual({
      address: "Jl. Baru",
      phone: "0822",
      active: false,
    })
  })
  it("sends what was typed over the same field", () => {
    expect(keepOthers(start, { ...start, phone: "" }, { ...start, phone: "0833" }).phone).toBe("")
  })
})
