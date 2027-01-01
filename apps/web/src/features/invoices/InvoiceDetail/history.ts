import { formatDate } from "@/lib/format"
import type { InvoiceBackendStatus, InvoiceDetail } from "@/types/api"

// Stored status to its label.
const BACKEND_LABEL: Record<InvoiceBackendStatus, string> = {
  draft: "Draf",
  sent: "Dikirim",
  overdue: "Terlambat",
  paid: "Dibayar",
  cancelled: "Dibatalkan",
}

export type HistoryItem = {
  id: number
  changedAt: string
  // Absent on the creation row
  by?: string
  action: string
  note?: string
  hasProof: boolean
}

// Creation is synthesised from createdAt.
export function historyItems(
  inv: Pick<InvoiceDetail, "createdAt" | "history" | "replacesInvoiceNo">,
): HistoryItem[] {
  const created: HistoryItem = {
    id: 0,
    changedAt: inv.createdAt,
    action: inv.replacesInvoiceNo
      ? `Dibuat sebagai Draf, pengganti ${inv.replacesInvoiceNo}`
      : "Dibuat sebagai Draf",
    hasProof: false,
  }
  const moves = (inv.history ?? []).map((e) => {
    // A note row keeps the status.
    const noteOnly = e.fromStatus === e.toStatus && Boolean(e.note)
    return {
      id: e.id,
      changedAt: e.changedAt,
      by: e.changedByName,
      action: noteOnly
        ? (e.note ?? "")
        : `${BACKEND_LABEL[e.fromStatus] ?? e.fromStatus} menjadi ${BACKEND_LABEL[e.toStatus] ?? e.toStatus}`,
      note: noteOnly ? undefined : e.note || undefined,
      hasProof: !noteOnly && e.toStatus === "paid" && Boolean(e.paymentProofKey),
    }
  })
  return [created, ...moves]
}

// Reason given for the cancel.
export function cancelReason(inv: Pick<InvoiceDetail, "history">): string | undefined {
  const events = inv.history ?? []
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].toStatus === "cancelled") return events[i].note || undefined
  }
  return undefined
}

// Coretax lines under the status.
export function coretaxNotes(
  inv: Pick<
    InvoiceDetail,
    "coretaxExportedAt" | "filedPredecessorNo" | "filedPredecessorBuyerChanged"
  >,
): string[] {
  const out: string[] = []
  if (inv.coretaxExportedAt)
    out.push(`Sudah diekspor ke Coretax pada ${formatDate(inv.coretaxExportedAt)}.`)
  // Another buyer needs a new faktur.
  if (inv.filedPredecessorNo)
    out.push(
      inv.filedPredecessorBuyerChanged
        ? `Faktur ${inv.filedPredecessorNo} sudah diekspor ke Coretax dengan data pembeli yang berbeda. Batalkan faktur itu di Coretax, lalu buat faktur baru dari invoice ini.`
        : `Faktur ${inv.filedPredecessorNo} sudah diekspor ke Coretax, jadi buat faktur pengganti di Coretax dari faktur tersebut.`,
    )
  return out
}
