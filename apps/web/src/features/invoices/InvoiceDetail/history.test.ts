import { describe, expect, it } from "vitest"
import type { InvoiceBackendStatus, InvoiceDetail, InvoiceStatusEvent } from "@/types/api"
import { cancelReason, coretaxNotes, historyItems } from "./history"

function event(
  id: number,
  fromStatus: InvoiceBackendStatus,
  toStatus: InvoiceBackendStatus,
  extra: Partial<InvoiceStatusEvent> = {},
): InvoiceStatusEvent {
  return {
    id,
    fromStatus,
    toStatus,
    changedBy: 1,
    changedByName: "Admin",
    changedAt: `2026-09-0${id}T03:00:00Z`,
    ...extra,
  }
}

describe("historyItems", () => {
  it("starts with creation and labels every move", () => {
    const items = historyItems({
      createdAt: "2026-09-01T02:00:00Z",
      history: [
        event(1, "draft", "sent"),
        event(2, "sent", "paid", { paymentProofKey: "invoices/9/payment/1-bukti.pdf" }),
      ],
    })
    expect(items.map((i) => [i.action, i.hasProof, i.by])).toEqual([
      ["Dibuat sebagai Draf", false, undefined],
      ["Draf menjadi Dikirim", false, "Admin"],
      ["Dikirim menjadi Dibayar", true, "Admin"],
    ])
  })

  it("shows a note that keeps the status as itself", () => {
    const [, changed] = historyItems({
      createdAt: "2026-09-01T02:00:00Z",
      history: [event(1, "paid", "paid", { note: "Penerima dikosongkan" })],
    })
    expect([changed.action, changed.note, changed.hasProof]).toEqual([
      "Penerima dikosongkan",
      undefined,
      false,
    ])
  })

  it("names the invoice a replacement replaces", () => {
    const [created] = historyItems({
      createdAt: "2026-09-01T02:00:00Z",
      history: [],
      replacesInvoiceNo: "INV-1",
    })
    expect(created.action).toBe("Dibuat sebagai Draf, pengganti INV-1")
  })

  it("keeps the cancel reason as a note", () => {
    const items = historyItems({
      createdAt: "2026-09-01T02:00:00Z",
      history: [event(1, "sent", "cancelled", { note: "Salah harga" })],
    })
    expect(items[1]).toMatchObject({ action: "Dikirim menjadi Dibatalkan", note: "Salah harga" })
  })
})

describe("cancelReason", () => {
  it.each<[string, InvoiceStatusEvent[], string | undefined]>([
    ["latest cancel note", [event(1, "draft", "cancelled", { note: "Salah PO" })], "Salah PO"],
    ["no cancel", [event(1, "draft", "sent")], undefined],
    ["empty note", [event(1, "draft", "cancelled", { note: "" })], undefined],
  ])("%s", (_name, history, want) => {
    expect(cancelReason({ history })).toBe(want)
  })
})

describe("history without events", () => {
  it("shows only the creation row when history is missing", () => {
    const items = historyItems({ createdAt: "2026-09-01T02:00:00Z" } as InvoiceDetail)
    expect(items.map((i) => i.action)).toEqual(["Dibuat sebagai Draf"])
  })

  it("has no cancel reason when history is missing", () => {
    expect(cancelReason({} as InvoiceDetail)).toBeUndefined()
  })

  it("prints an unknown stored status as is", () => {
    const items = historyItems({
      createdAt: "2026-09-01T02:00:00Z",
      history: [event(1, "void" as InvoiceBackendStatus, "archived" as InvoiceBackendStatus)],
    })
    expect(items[1].action).toBe("void menjadi archived")
  })
})

describe("coretaxNotes", () => {
  it("says nothing before an export", () => {
    expect(coretaxNotes({ filedPredecessorBuyerChanged: false })).toEqual([])
  })

  it("names the export day and a filed predecessor", () => {
    expect(
      coretaxNotes({
        coretaxExportedAt: "2026-11-02T03:00:00Z",
        filedPredecessorNo: "INV-00071/GNS/X/2026",
        filedPredecessorBuyerChanged: false,
      }),
    ).toEqual([
      "Sudah diekspor ke Coretax pada 02 Nov 2026.",
      "Faktur INV-00071/GNS/X/2026 sudah diekspor ke Coretax, jadi buat faktur pengganti di Coretax dari faktur tersebut.",
    ])
    expect(
      coretaxNotes({
        filedPredecessorNo: "INV-00071/GNS/X/2026",
        filedPredecessorBuyerChanged: true,
      }),
    ).toEqual([
      "Faktur INV-00071/GNS/X/2026 sudah diekspor ke Coretax dengan data pembeli yang berbeda. Batalkan faktur itu di Coretax, lalu buat faktur baru dari invoice ini.",
    ])
  })
})
