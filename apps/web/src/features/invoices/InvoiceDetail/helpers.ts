import type { ClientInfo } from "@/features/quotations/types"
import { formatDate, formatPhone } from "@/lib/format"
import { deriveInvoiceStatus } from "@/lib/status"
import type {
  InvoiceBackendRow,
  InvoiceBackendStatus,
  InvoiceDetail,
  InvoiceTransition,
  UpdateInvoiceRecipientInput,
} from "@/types/api"
import type { InvoiceDisplayStatus } from "../types"

// Badge status, cancelled kept visible.
export function invoiceDisplayStatus(inv: InvoiceBackendRow): InvoiceDisplayStatus {
  if (inv.status === "cancelled") return "DIBATALKAN"
  return deriveInvoiceStatus(inv)
}

// Stored status to its label.
const BACKEND_LABEL: Record<InvoiceBackendStatus, string> = {
  draft: "Draf",
  sent: "Dikirim",
  overdue: "Terlambat",
  paid: "Dibayar",
  cancelled: "Dibatalkan",
}

export type InvoiceActionKind = "send" | "pay" | "cancel"

export type InvoiceAction = {
  kind: InvoiceActionKind
  label: string
  requiresNote: boolean
}

// Terlambat is derived, never a button.
const ACTION_BY_TARGET: Partial<
  Record<InvoiceBackendStatus, { kind: InvoiceActionKind; label: string }>
> = {
  sent: { kind: "send", label: "Tandai Dikirim" },
  paid: { kind: "pay", label: "Tandai Dibayar" },
  cancelled: { kind: "cancel", label: "Batalkan Invoice" },
}

const ACTION_ORDER: InvoiceActionKind[] = ["send", "pay", "cancel"]

// Server transitions to buttons.
export function invoiceActions(transitions: InvoiceTransition[] | undefined): InvoiceAction[] {
  const out: InvoiceAction[] = []
  for (const t of transitions ?? []) {
    const action = ACTION_BY_TARGET[t.to]
    if (!action || out.some((a) => a.kind === action.kind)) continue
    out.push({ ...action, requiresNote: t.requiresNote })
  }
  return out.sort((a, b) => ACTION_ORDER.indexOf(a.kind) - ACTION_ORDER.indexOf(b.kind))
}

// Filed invoices keep their dates.
export function datesLocked(status: InvoiceBackendStatus): boolean {
  return status === "paid" || status === "cancelled"
}

// DATE columns, first ten characters.
export function toInputDate(iso: string | undefined): string {
  if (!iso) return ""
  const day = iso.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : ""
}

// Midnight WIB keeps the calendar day.
export function toApiDate(day: string): string {
  return `${day}T00:00:00+07:00`
}

// Client-side date checks.
export function datesProblem(invoiceDate: string, dueDate: string): string | null {
  if (!invoiceDate) return "Tanggal invoice wajib diisi."
  if (!dueDate) return "Tanggal jatuh tempo wajib diisi."
  if (dueDate < invoiceDate) return "Tanggal jatuh tempo tidak boleh sebelum tanggal invoice."
  return null
}

// Changed fields only.
export function datesPatch(
  inv: Pick<InvoiceBackendRow, "invoiceDate" | "dueDate">,
  invoiceDate: string,
  dueDate: string,
): { invoiceDate?: string; dueDate?: string } {
  const out: { invoiceDate?: string; dueDate?: string } = {}
  if (invoiceDate !== toInputDate(inv.invoiceDate)) out.invoiceDate = toApiDate(invoiceDate)
  if (dueDate !== toInputDate(inv.dueDate)) out.dueDate = toApiDate(dueDate)
  return out
}

// Strips the folder and timestamp prefix.
export function fileNameFromKey(objectKey: string | undefined): string {
  if (!objectKey) return ""
  const last = objectKey.split("/").pop() ?? ""
  const dash = last.indexOf("-")
  return dash >= 0 ? last.slice(dash + 1) : last
}

// Label for a company recipient.
export const COMPANY_RECIPIENT = "Email Perusahaan"

// Client card, contact is the stored recipient.
export function clientInfoOf(inv: InvoiceDetail): ClientInfo {
  return {
    narahubung: inv.billToCompany ? COMPANY_RECIPIENT : inv.contactName,
    phone: formatPhone(inv.contactDialCode, inv.contactPhone),
    email: inv.contactEmail,
    nomorTKU: inv.companyTkuId,
    npwp: inv.companyNpwp,
    lokasi: inv.companyAddress,
    country: inv.companyCountryCode,
    referenceNumber: inv.clientRefNo,
  }
}

export type HistoryItem = {
  id: number
  changedAt: string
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
      action: noteOnly
        ? (e.note ?? "")
        : `${BACKEND_LABEL[e.fromStatus] ?? e.fromStatus} → ${BACKEND_LABEL[e.toStatus] ?? e.toStatus}`,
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
  inv: Pick<InvoiceDetail, "coretaxExportedAt" | "replacesCoretaxExportedAt" | "replacesInvoiceNo">,
): string[] {
  const out: string[] = []
  if (inv.coretaxExportedAt)
    out.push(`Sudah diekspor ke Coretax pada ${formatDate(inv.coretaxExportedAt)}.`)
  if (inv.replacesCoretaxExportedAt) {
    const no = inv.replacesInvoiceNo ?? "invoice sebelumnya"
    out.push(
      `Faktur ${no} sudah diekspor ke Coretax, jadi buat faktur pengganti di Coretax dari faktur tersebut.`,
    )
  }
  return out
}

// Paid day checks, as the API.
export function paidDateProblem(day: string, invoiceDate: string, today: string): string | null {
  if (!day) return "Tanggal pembayaran wajib diisi."
  if (day > today) return "Tanggal pembayaran tidak boleh setelah hari ini."
  if (invoiceDate && day < invoiceDate)
    return "Tanggal pembayaran tidak boleh sebelum tanggal invoice."
  return null
}

// A contact id, or the company.
export type RecipientChoice = number | "company"

// The stored recipient as a choice.
export function recipientChoice(
  inv: Pick<InvoiceDetail, "billToCompany" | "contactId">,
): RecipientChoice | undefined {
  return inv.billToCompany ? "company" : inv.contactId
}

// A choice as the request body.
export function recipientInput(choice: RecipientChoice): UpdateInvoiceRecipientInput {
  return choice === "company"
    ? { billToCompany: true }
    : { contactId: choice, billToCompany: false }
}
