import { describe, expect, it } from "vitest"
import { formatNumber } from "@/lib/format"
import {
  approval,
  bucketLabel,
  bucketSeries,
  buckets,
  changeText,
  chartUnit,
  isRange,
  periodText,
  previousSpan,
  readRange,
  toPeriod,
  writeRange,
} from "./period"

const TODAY = "2027-01-02"
const LAST_90 = { from: "2026-10-04", to: TODAY }

describe("dashboard days in the URL", () => {
  it.each([
    ["nothing", {}, LAST_90],
    [
      "both days",
      { from: "2025-01-01", to: "2025-12-31" },
      { from: "2025-01-01", to: "2025-12-31" },
    ],
    ["a single day", { from: TODAY, to: TODAY }, { from: TODAY, to: TODAY }],
    // A bad pair reads as default.
    ["reversed days", { from: "2026-02-01", to: "2026-01-01" }, LAST_90],
    ["half a pair", { from: "2026-02-01" }, LAST_90],
    ["a day that is none", { from: "2026-02-30", to: "2026-03-01" }, LAST_90],
    ["a year mistyped", { from: "0026-02-01", to: "2026-03-01" }, LAST_90],
  ])("reads %s", (_name, raw, want) => {
    expect(readRange(raw, TODAY)).toEqual(want)
    expect(readRange(writeRange(want, TODAY), TODAY)).toEqual(want)
  })

  it("leaves the default out of the URL", () => {
    expect(writeRange(LAST_90, TODAY)).toEqual({})
    expect(writeRange({ ...LAST_90, to: "2027-01-01" }, TODAY)).toEqual({
      from: "2026-10-04",
      to: "2027-01-01",
    })
  })

  it("needs both days in order", () => {
    expect(isRange({ from: "2026-01-02", to: "2026-01-01" })).toBe(false)
    expect(isRange({ from: "", to: "2026-01-01" })).toBe(false)
  })
})

describe("toPeriod", () => {
  it.each([
    ["past days", { from: "2026-01-01", to: "2026-01-31" }, "2026-02-01"],
    ["a month still running", { from: "2027-01-01", to: "2027-01-31" }, "2027-01-03"],
    ["days all to come", { from: "2027-02-01", to: "2027-02-28" }, "2027-03-01"],
  ])("ends %s", (_name, range, to) => {
    expect(toPeriod(range, TODAY)).toEqual({ from: range.from, to })
  })

  it("names its days", () => {
    expect(periodText({ from: "2026-01-01", to: "2026-02-01" })).toBe(
      "1 Jan 2026 sampai 31 Jan 2026",
    )
    expect(periodText({ from: "2026-01-01", to: "2026-01-02" })).toBe("1 Jan 2026")
  })
})

describe("previousSpan", () => {
  it.each([
    ["a whole month", ["2026-03-01", "2026-04-01"], ["2026-02-01", "2026-03-01"]],
    ["a whole year", ["2026-01-01", "2027-01-01"], ["2025-01-01", "2026-01-01"]],
    ["free days", ["2026-03-05", "2026-03-15"], ["2026-02-23", "2026-03-05"]],
    ["a single day", ["2027-01-01", "2027-01-02"], ["2026-12-31", "2027-01-01"]],
  ])("%s", (_name, [from, to], [prevFrom, prevTo]) => {
    expect(previousSpan({ from, to })).toEqual({ from: prevFrom, to: prevTo })
  })
})

describe("chart buckets", () => {
  it.each([
    [{ from: "2026-01-01", to: "2026-02-01" }, "Hari", 31, "1 Jan"],
    [{ from: "2026-01-01", to: "2026-02-02" }, "Minggu", 5, "1 Jan"],
    [{ from: "2026-01-15", to: "2026-08-03" }, "Minggu", 29, "15 Jan"],
    [{ from: "2026-01-15", to: "2026-08-04" }, "Bulan", 8, "Jan 26"],
  ])("%j by %s", (period, unit, count, first) => {
    expect(chartUnit(period)).toBe(unit)
    const starts = buckets(period, chartUnit(period))
    expect(starts).toHaveLength(count)
    expect(bucketLabel(starts[0], chartUnit(period))).toBe(first)
  })

  it("sums days into weeks and keeps months apart", () => {
    const point = (month: string, value: string) => ({ month, value })
    const weeks = buckets({ from: "2026-12-28", to: "2027-01-10" }, "Minggu")
    expect(
      bucketSeries(
        [point("2026-12-28", "1"), point("2027-01-03", "2"), point("2027-01-04", "4")],
        weeks,
      ),
    ).toEqual([3, 4])
    const months = buckets({ from: "2026-11-15", to: "2027-02-01" }, "Bulan")
    expect(months).toEqual(["2026-11-15", "2026-12-01", "2027-01-01"])
    expect(bucketSeries([point("2026-11", "5"), point("2027-01", "6")], months)).toEqual([5, 0, 6])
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
    expect(approval(rows)).toEqual({ rate: "30%", note: "3 dari 10" })
  })
  it("has no rate before anything was sent", () => {
    expect(approval([count("draft", 4)])).toEqual({ rate: "-" })
  })
})
