import { describe, expect, it } from "vitest"
import type { InvoiceBackendStatus } from "@/types/api"
import { datesLocked, datesPatch, datesProblem, toApiDate, toInputDate } from "./dates"

describe("datesLocked", () => {
  it.each<[InvoiceBackendStatus, boolean]>([
    ["draft", false],
    ["sent", false],
    ["overdue", false],
    ["paid", true],
    ["cancelled", true],
  ])("%s", (status, want) => {
    expect(datesLocked(status)).toBe(want)
  })
})

describe("date conversion", () => {
  it.each<[string | undefined, string]>([
    ["2026-09-24T00:00:00Z", "2026-09-24"],
    ["2026-09-24T00:00:00+07:00", "2026-09-24"],
    ["2026-09-24", "2026-09-24"],
    [undefined, ""],
    ["garbage", ""],
  ])("toInputDate(%s)", (iso, want) => {
    expect(toInputDate(iso)).toBe(want)
  })

  it("sends midnight WIB", () => {
    expect(toApiDate("2026-09-24")).toBe("2026-09-24T00:00:00+07:00")
  })
})

describe("datesProblem", () => {
  it.each<[string, string, string, string | null]>([
    ["valid range", "2026-09-01", "2026-10-01", null],
    ["same day", "2026-09-01", "2026-09-01", null],
    [
      "due before invoice",
      "2026-09-10",
      "2026-09-01",
      "Tanggal jatuh tempo tidak boleh sebelum tanggal invoice.",
    ],
    ["missing invoice date", "", "2026-09-01", "Tanggal invoice wajib diisi."],
    ["missing due date", "2026-09-01", "", "Tanggal jatuh tempo wajib diisi."],
  ])("%s", (_name, invoiceDate, dueDate, want) => {
    expect(datesProblem(invoiceDate, dueDate)).toBe(want)
  })
})

describe("datesPatch", () => {
  const inv = { invoiceDate: "2026-09-01T00:00:00Z", dueDate: "2026-10-01T00:00:00Z" }

  it.each<[string, string, string, Record<string, string>]>([
    ["nothing changed", "2026-09-01", "2026-10-01", {}],
    ["due only", "2026-09-01", "2026-10-15", { dueDate: "2026-10-15T00:00:00+07:00" }],
    [
      "both",
      "2026-09-02",
      "2026-10-15",
      { invoiceDate: "2026-09-02T00:00:00+07:00", dueDate: "2026-10-15T00:00:00+07:00" },
    ],
  ])("%s", (_name, invoiceDate, dueDate, want) => {
    expect(datesPatch(inv, invoiceDate, dueDate)).toEqual(want)
  })
})
