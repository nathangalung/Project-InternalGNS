import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type DatePreset, presetRange, rangeError, resolveRange, yearInJakarta } from "./date-range"

describe("resolveRange", () => {
  afterEach(() => vi.useRealTimers())

  it("passes a custom range through untouched", () => {
    expect(resolveRange("custom", "2026-01-05", "2026-02-10")).toEqual({
      start: "2026-01-05",
      end: "2026-02-10",
    })
  })

  it("sends no bounds for the all-time preset", () => {
    expect(resolveRange("all", "2026-01-05", "2026-02-10")).toEqual({ start: "", end: "" })
  })

  // At 14:00 WIB, same day in UTC.
  it.each<[string, string, string]>([
    ["last-7-days", "2026-09-17", "2026-09-24"],
    ["last-30-days", "2026-08-25", "2026-09-24"],
    ["unknown preset is today only", "2026-09-24", "2026-09-24"],
  ])("%s ends today", (preset, start, end) => {
    vi.useFakeTimers({ now: new Date("2026-09-24T14:00:00+07:00") })
    expect(resolveRange(preset, "", "")).toEqual({ start, end })
  })

  // Regression: before 07:00 WIB, UTC lags.
  it.each<[string, string, string]>([
    ["last-7-days", "2026-09-17", "2026-09-24"],
    ["last-30-days", "2026-08-25", "2026-09-24"],
  ])("%s uses the WIB day just after midnight", (preset, start, end) => {
    vi.useFakeTimers({ now: new Date("2026-09-24T02:30:00+07:00") })
    expect(resolveRange(preset, "", "")).toEqual({ start, end })
  })

  it("crosses a month and a year boundary in WIB", () => {
    vi.useFakeTimers({ now: new Date("2027-01-03T00:15:00+07:00") })
    expect(resolveRange("last-7-days", "", "")).toEqual({ start: "2026-12-27", end: "2027-01-03" })
  })
})

// Presets give WIB days in any zone.
describe("presetRange", () => {
  beforeEach(() => {
    vi.stubEnv("TZ", "America/Los_Angeles")
    // At 02:30 WIB, yesterday in Los Angeles.
    vi.useFakeTimers({ now: new Date("2026-09-24T02:30:00+07:00") })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it.each<[DatePreset, string, string]>([
    ["today", "2026-09-24", "2026-09-24"],
    ["last-7-days", "2026-09-17", "2026-09-24"],
    ["last-30-days", "2026-08-25", "2026-09-24"],
    // Kustom opens on the last 30 days.
    ["custom", "2026-08-25", "2026-09-24"],
    ["all", "", ""],
  ])("%s", (preset, start, end) => {
    expect(presetRange(preset)).toEqual({ start, end })
  })

  it("reads the WIB year", () => {
    vi.setSystemTime(new Date("2027-01-01T00:30:00+07:00"))
    expect(yearInJakarta()).toBe(2027)
  })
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
