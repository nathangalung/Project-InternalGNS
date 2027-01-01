import { describe, expect, it } from "vitest"
import { yearInJakarta } from "@/lib/date-range"
import { formatNumber } from "@/lib/format"
import {
  approval,
  changeText,
  previousSpan,
  readPeriod,
  validateDashboardSearch,
  writePeriod,
} from "./period"

describe("dashboard period in the URL", () => {
  const year = yearInJakarta()

  it("leaves this year out and keeps the rest", () => {
    expect(writePeriod({ year, month: null })).toEqual({})
    expect(writePeriod({ year: year - 1, month: 0 })).toEqual({ year: year - 1, month: 1 })
    expect(writePeriod(null)).toEqual({ year: "all" })
  })

  it.each([
    [{}, { year, month: null }],
    [
      { year: "2025", month: "12" },
      { year: 2025, month: 11 },
    ],
    [{ year: "all", month: 3 }, null],
    // A bad value reads as default.
    [
      { year: year + 1, month: 13 },
      { year, month: null },
    ],
    [{ year: 2023 }, { year, month: null }],
    [
      { year: "abc", month: 0 },
      { year, month: null },
    ],
  ])("reads %j", (raw, want) => {
    expect(readPeriod(raw)).toEqual(want)
    expect(readPeriod(validateDashboardSearch(raw))).toEqual(want)
  })
})

describe("previousSpan", () => {
  it.each([
    ["a past year, whole", { year: 2025, month: null }, "2026-12-30", "2024-01-01", "2025-01-01"],
    ["this year, same days", { year: 2026, month: null }, "2026-03-10", "2025-01-01", "2025-03-11"],
    ["January, last December", { year: 2026, month: 0 }, "2026-12-30", "2025-12-01", "2026-01-01"],
    ["this month, same days", { year: 2026, month: 11 }, "2026-12-01", "2026-11-01", "2026-11-02"],
    ["a longer month, capped", { year: 2026, month: 2 }, "2026-03-31", "2026-02-01", "2026-03-01"],
  ])("%s", (_name, filters, today, from, to) => {
    expect(previousSpan(filters, today)).toEqual({ from, to })
  })

  it("has none for a month not begun", () => {
    expect(previousSpan({ year: 2026, month: 5 }, "2026-05-31")).toBeNull()
  })
})

describe("changeText", () => {
  it.each([
    [112, 100, "Naik 12% dari 100"],
    [50, 100, "Turun 50% dari 100"],
    [100, 100, "Sama dengan sebelumnya"],
    [1001, 1000, "Naik kurang dari 1% dari 1.000"],
    // Nothing earlier, nothing to say.
    [5, 0, undefined],
    [0, 0, "Sama dengan sebelumnya"],
    // A percent would mislead here.
    [-50, -100, "Sebelumnya -100"],
    [20000, 100, "Sebelumnya 100"],
  ])("%d after %d", (now, before, want) => {
    expect(changeText(now, before, formatNumber)).toBe(want)
  })
})

describe("approval", () => {
  const count = (status: string, count: number) => ({ status, label: status, count })
  it("counts accepted over what reached the client", () => {
    const rows = [
      count("draft", 90),
      count("sent", 5),
      count("revision", 7),
      count("accepted", 3),
      count("rejected", 2),
      count("cancelled", 40),
    ]
    expect(approval(rows)).toEqual({ rate: "30%", note: "3 dari 10 yang dikirim ke klien" })
  })
  it("has no rate before anything was sent", () => {
    expect(approval([count("draft", 4)])).toEqual({ rate: "-" })
  })
})
