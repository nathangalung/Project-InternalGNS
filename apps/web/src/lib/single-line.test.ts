import { describe, expect, it } from "vitest"

import { keepLines, singleLine } from "./single-line"

describe("singleLine", () => {
  it("joins lines with a single space", () => {
    expect(singleLine("Series 6200ZZ\r\nBALL BEARING \n\n 6205ZZ\n")).toBe(
      "Series 6200ZZ BALL BEARING 6205ZZ",
    )
  })
  it("keeps a single line", () => {
    expect(singleLine("  Tali  PP ")).toBe("Tali  PP")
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
