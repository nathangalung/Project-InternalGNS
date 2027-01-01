import { Link } from "@tanstack/react-router"
import { useId } from "react"
import StatusBadge from "@/components/shared/StatusBadge"
import { useTrailState } from "@/hooks/useNavTrail"
import { formatDate } from "@/lib/format"
import { ui } from "@/lib/ui"
import type { InvoiceDetail } from "@/types/api"
import type { InvoiceDisplayStatus } from "../types"
import { INVOICE_LABEL, INVOICE_STATUS_STYLE } from "../types"
import { cancelReason, coretaxNotes } from "./history"
import type { InvoiceAction, InvoiceActionKind } from "./statusActions"

type StatusBarProps = {
  inv: InvoiceDetail
  status: InvoiceDisplayStatus
  actions: InvoiceAction[]
  busy: boolean
  onAction: (kind: InvoiceActionKind | "replace") => void
}

// Facts the badge leaves out.
function describe(inv: InvoiceDetail, status: InvoiceDisplayStatus): string | null {
  if (inv.status === "paid") {
    return inv.paidAt ? `Dibayar pada ${formatDate(inv.paidAt)}.` : null
  }
  if (inv.status === "cancelled") {
    const reason = cancelReason(inv)
    const head = reason
      ? `Dibatalkan. Alasan: ${reason}${/[.!?]$/.test(reason) ? "" : "."}`
      : "Invoice ini sudah dibatalkan."
    // Ubah PO stays open until the Pengganti.
    return inv.canReplace
      ? `${head} Perbaiki PO melalui Ubah PO bila perlu, lalu terbitkan invoice pengganti.`
      : head
  }
  if (status === "OVERDUE") {
    return "Terlambat ditentukan otomatis dari tanggal jatuh tempo."
  }
  if (inv.status === "sent") return "Status menjadi Dibayar otomatis setelah pembayarannya lunas."
  return null
}

// Buttons come from allowedTransitions.
export default function StatusBar({ inv, status, actions, busy, onAction }: StatusBarProps) {
  const trail = useTrailState()
  const titleId = useId()
  const badge = INVOICE_STATUS_STYLE[status]
  const quotationId = String(inv.quotationId)
  const summary = describe(inv, status)
  return (
    <section
      className={`${ui.statusBar} gap-6 max-lg:flex-col max-lg:items-start`}
      aria-labelledby={titleId}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id={titleId} className={ui.sectionTitle}>
            Status Invoice
          </h2>
          <StatusBadge bg={badge.bg} color={badge.color}>
            {INVOICE_LABEL[status]}
          </StatusBadge>
        </div>
        {summary && (
          <p className="mt-1 text-sm text-dark-600 [overflow-wrap:anywhere]">{summary}</p>
        )}
        {coretaxNotes(inv).map((note) => (
          <p key={note} className="mt-1 text-sm text-dark-600">
            {note}
          </p>
        ))}
        {inv.replacesInvoiceId && (
          <p className="mt-1 text-sm text-dark-600">
            Menggantikan{" "}
            <Link
              to="/invoices/$id"
              params={{ id: quotationId }}
              search={{ invoiceId: inv.replacesInvoiceId }}
              state={trail}
              className={ui.entityLink}
            >
              {inv.replacesInvoiceNo ?? "invoice sebelumnya"}
            </Link>
          </p>
        )}
        {inv.replacedByInvoiceId && (
          <p className="mt-1 text-sm text-dark-600">
            Diganti oleh{" "}
            <Link
              to="/invoices/$id"
              params={{ id: quotationId }}
              search={{ invoiceId: inv.replacedByInvoiceId }}
              state={trail}
              className={ui.entityLink}
            >
              invoice pengganti
            </Link>
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-3 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
        {actions.map((a) => (
          <button
            key={a.kind}
            type="button"
            className={a.kind === "cancel" ? ui.btnOutline : ui.btnPrimary}
            onClick={() => onAction(a.kind)}
            disabled={busy}
          >
            {a.label}
          </button>
        ))}
        {inv.canReplace && (
          <button
            type="button"
            className={ui.btnPrimary}
            onClick={() => onAction("replace")}
            disabled={busy}
          >
            Terbitkan Pengganti
          </button>
        )}
      </div>
    </section>
  )
}
