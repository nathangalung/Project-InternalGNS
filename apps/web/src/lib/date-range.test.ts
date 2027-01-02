import { afterEach, describe, expect, it, vi } from "vitest"
import { addDays, rangeError, todayInJakarta } from "./date-range"

describe("todayInJakarta", () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  // Before 07:00 WIB, UTC lags.
  it.each([
    ["2026-09-24T14:00:00+07:00", "2026-09-24"],
    ["2027-01-01T00:30:00+07:00", "2027-01-01"],
  ])("at %s is %s in any zone", (now, want) => {
    vi.stubEnv("TZ", "America/Los_Angeles")
    vi.useFakeTimers({ now: new Date(now) })
    expect(todayInJakarta()).toBe(want)
  })
})

it("adds days across a month and a year", () => {
  expect(addDays("2026-12-31", 1)).toBe("2027-01-01")
  expect(addDays("2028-03-01", -1)).toBe("2028-02-29")
})

describe("rangeError", () => {
  it.each([
    ["2026-12-02", "2026-12-01", "Tanggal akhir tidak boleh sebelum tanggal awal."],
    ["2026-12-01", "2026-12-01", null],
    ["", "2026-12-01", null],
    ["2026-12-01", "", null],
  ])("%s to %s", (from, to, want) => {
    expect(rangeError(from, to)).toBe(want)
  })
})
