import { describe, expect, it } from "vitest"
import type { InvoiceBackendRow, InvoiceBackendStatus } from "@/types/api"
import {
  deriveInvoiceStatus,
  QUOTATION_STATUS_LABELS,
  QUOTATION_STATUSES,
  quotationBadge,
  quotationStatusFromLabel,
  quotationStatusLabel,
} from "./status"

describe("quotation status labels", () => {
  it("round-trips every status", () => {
    for (const s of QUOTATION_STATUSES) {
      expect(quotationStatusFromLabel(quotationStatusLabel(s))).toBe(s)
    }
  })

  const cases = [
    { status: "cancelled", want: "Dibatalkan" },
    { status: "rejected", want: "Ditolak" },
  ] as const
  for (const c of cases) {
    it(`labels ${c.status} as ${c.want}`, () => {
      expect(quotationStatusLabel(c.status)).toBe(c.want)
    })
  }

  it("has a badge for every label", () => {
    for (const label of QUOTATION_STATUS_LABELS) {
      expect(quotationBadge[label]).toBeDefined()
    }
  })
})

function row(
  status: InvoiceBackendStatus,
  effectiveStatus: InvoiceBackendStatus = status,
  dueDate?: string,
): InvoiceBackendRow {
  return { status, effectiveStatus, dueDate } as InvoiceBackendRow
}

// The server's rule, never recomputed.
describe("deriveInvoiceStatus", () => {
  it.each<[string, InvoiceBackendRow, string]>([
    ["paid stays PAID", row("paid"), "PAID"],
    ["sent is SENT", row("sent"), "SENT"],
    ["draft is DRAFT", row("draft"), "DRAFT"],
    ["stored overdue is OVERDUE", row("overdue"), "OVERDUE"],
    ["server-derived overdue sent", row("sent", "overdue", "2026-06-15"), "OVERDUE"],
    ["server-derived overdue draft", row("draft", "overdue", "2026-06-15"), "OVERDUE"],
    // Server says sent, browser clock ignored.
    ["sent the server still calls sent", row("sent", "sent", "2000-01-01"), "SENT"],
    ["cancelled falls through to DRAFT", row("cancelled", "cancelled", "2000-01-01"), "DRAFT"],
  ])("%s", (_name, inv, want) => {
    expect(deriveInvoiceStatus(inv)).toBe(want)
  })

  it("defaults a missing invoice to DRAFT", () => {
    expect(deriveInvoiceStatus(null)).toBe("DRAFT")
    expect(deriveInvoiceStatus(undefined)).toBe("DRAFT")
  })
})
