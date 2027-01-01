import { describe, expect, it } from "vitest"
import { roundingProblem } from "./rounding"

describe("roundingProblem", () => {
  // The line sum is 1000000.50.
  const inv = { total: "1000500.50", rounding: "500.00" }
  it.each([
    ["1000000", true],
    ["1001000.49", true],
    ["1001000.50", false],
    ["999000.50", false],
    ["0", false],
  ])("%s", (total, ok) => {
    expect(roundingProblem(inv, total) === null).toBe(ok)
  })

  it("measures from the original total, never the corrected total", () => {
    expect(roundingProblem(inv, "2000000")).toContain("Rp1.000.000,50 harus di bawah Rp1.000.")
    expect(roundingProblem(inv, "")).toBe("Isi total yang benar.")
    expect(roundingProblem({ total: "500", rounding: "0" }, "0")).not.toBeNull()
  })
})
