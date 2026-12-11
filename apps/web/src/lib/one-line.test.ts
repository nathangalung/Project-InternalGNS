import { describe, expect, it } from "vitest"

import { keepLines, oneLine } from "./one-line"

describe("oneLine", () => {
  it("joins lines with one space", () => {
    expect(oneLine("Series 6200ZZ\r\nBALL BEARING \n\n 6205ZZ\n")).toBe(
      "Series 6200ZZ BALL BEARING 6205ZZ",
    )
  })
  it("keeps a single line", () => {
    expect(oneLine("  Tali  PP ")).toBe("Tali  PP")
  })
})

describe("keepLines", () => {
  const stored = "Series 6200ZZ\nBALL BEARING 6205ZZ"
  it("keeps the stored text when unedited", () => {
    expect(keepLines("Series 6200ZZ BALL BEARING 6205ZZ", stored)).toBe(stored)
  })
  it("takes an edit", () => {
    expect(keepLines("BALL BEARING 6205ZZ", stored)).toBe("BALL BEARING 6205ZZ")
  })
  it("takes new text", () => {
    expect(keepLines("Tali", undefined)).toBe("Tali")
  })
})
