import { describe, expect, it } from "vitest"
import type { InvoiceBackendRow, InvoiceBackendStatus, InvoiceTransition } from "@/types/api"
import { invoiceActions, invoiceDisplayStatus } from "./statusActions"

function row(
  status: InvoiceBackendStatus,
  effectiveStatus: InvoiceBackendStatus = status,
): InvoiceBackendRow {
  return { status, effectiveStatus } as InvoiceBackendRow
}

function move(to: InvoiceBackendStatus, requiresNote = false): InvoiceTransition {
  return { to, label: to, requiresNote }
}

describe("invoiceDisplayStatus", () => {
  it.each<[string, InvoiceBackendStatus, InvoiceBackendStatus, string]>([
    ["cancelled stays visible", "cancelled", "cancelled", "CANCELLED"],
    ["paid stays paid", "paid", "paid", "PAID"],
    ["draft the server calls overdue", "draft", "overdue", "OVERDUE"],
    ["sent the server calls sent", "sent", "sent", "SENT"],
    ["stored overdue", "overdue", "overdue", "OVERDUE"],
  ])("%s", (_name, status, effective, want) => {
    expect(invoiceDisplayStatus(row(status, effective))).toBe(want)
  })
})

describe("invoiceActions", () => {
  it.each<[string, InvoiceTransition[] | undefined, string[]]>([
    [
      "draft offers send, then the cancel a replacement needs",
      [move("cancelled", true), move("sent")],
      ["send", "cancel"],
    ],
    [
      "sent offers cancel, paid follows payments",
      [move("paid"), move("cancelled", true)],
      ["cancel"],
    ],
    ["overdue is never a button", [move("overdue"), move("paid")], []],
    ["draft target is never a button", [move("draft")], []],
    ["terminal has none", [], []],
    ["missing list has none", undefined, []],
    ["duplicates collapse", [move("sent"), move("sent")], ["send"]],
  ])("%s", (_name, transitions, want) => {
    expect(invoiceActions(transitions).map((a) => a.kind)).toEqual(want)
  })

  it("keeps the server's note requirement", () => {
    const [cancel] = invoiceActions([move("cancelled", true)])
    expect(cancel).toEqual({
      kind: "cancel",
      label: "Batalkan Invoice",
      requiresNote: true,
    })
  })
})
