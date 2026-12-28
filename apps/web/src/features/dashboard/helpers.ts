import { addDays } from "@/lib/date-range"
import { formatDate, formatNumber, formatRupiah, toNum } from "@/lib/format"
import { roleCanAccess, type Section } from "@/lib/rbac"
import {
  deriveInvoiceStatus,
  type InvoiceStatus,
  type QuotationStatusLabel,
  quotationBadge,
  quotationStatusLabel,
} from "@/lib/status"
import type { DashboardStatusCount, InvoiceBackendRow, QuotationListRow, Role } from "@/types/api"

// Shared revenue name, booked on DPP.
export const REVENUE_LABEL = "Pendapatan (DPP)"

// Overview card list targets.
const CARD_TARGETS = {
  invoices: { to: "/invoices", section: "invoices" },
  quotations: { to: "/quotations", section: "quotation" },
  purchaseOrders: { to: "/purchase-orders", section: "purchase-orders" },
} as const satisfies Record<string, { to: string; section: Section }>

export type CardKey = keyof typeof CARD_TARGETS
export type CardRoute = (typeof CARD_TARGETS)[CardKey]["to"]

// Unreachable list stays a plain figure.
export function cardRoute(key: CardKey, role: Role | undefined): CardRoute | null {
  const target = CARD_TARGETS[key]
  return roleCanAccess(role, target.section) ? target.to : null
}

// Days from `from` until before `to`.
export type Period = { from: string; to: string }

// Kustom range with an inclusive end.
function kustom(period: Period) {
  return { preset: "kustom" as const, from: period.from, to: addDays(period.to, -1) }
}

// Quotation or PO list behind a card.
export function documentSearch(period: Period | null, status?: string) {
  return { ...(status ? { status } : {}), ...(period ? kustom(period) : {}) }
}

// Total PO leaves cancelled ones out.
export const ACTIVE_PO = "PENDING,UPLOADED,ON_PROGRESS,DELIVERED"

// Invoice list behind a card.
export function invoiceSearch(period: Period | null, status?: string) {
  const range = period ? kustom(period) : null
  return {
    ...(status ? { status } : {}),
    ...(range ? { created: range.preset, createdFrom: range.from, createdTo: range.to } : {}),
  }
}

// Same week the due soon count reads.
export function dueSoonSearch(today: string) {
  return {
    status: "draft,sent",
    due: "kustom" as const,
    dueFrom: today,
    dueTo: addDays(today, 7),
  }
}

// Count for one status.
export function statusCount(
  list: DashboardStatusCount[] | undefined,
  status: string,
): number | undefined {
  return list?.find((s) => s.status === status)?.count
}

// Rupiah axis steps at least 1 Jt.
export const RP_AXIS_STEP = 1_000_000

export type Badge = { bg: string; color: string }

// Unknown status badge, 9.7:1.
export const NEUTRAL_BADGE: Badge = { bg: "#F3F4F6", color: "#374151" }

export type RecentQuotation = {
  id: number
  quotationNo: string
  version: number
  client: string
  clientId: number
  date: string
  productCount: number
  total: string
  label: string
  badge: Badge
}

// Unknown status falls back, never crashes.
export function toRecentQuotation(
  q: QuotationListRow,
  labels: DashboardStatusCount[] = [],
): RecentQuotation {
  const known: QuotationStatusLabel | undefined = quotationStatusLabel(q.status)
  const apiLabel = labels.find((s) => s.status === q.status)?.label
  return {
    id: q.id,
    quotationNo: q.quotationNo,
    version: q.version,
    client: q.companyName,
    clientId: q.companyClientId,
    date: formatDate(q.createdAt),
    productCount: q.productCount,
    total: `Rp${formatNumber(q.grandTotal)}`,
    label: apiLabel ?? known ?? q.status,
    badge: (known && quotationBadge[known]) || NEUTRAL_BADGE,
  }
}

export type RecentInvoice = {
  id: number
  quotationId: number
  clientId: number
  invoiceNo: string
  client: string
  invoiceDate: string
  dueDate: string
  total: string
  status: InvoiceStatus
}

// Drop cancelled again in case filter lost.
export function toRecentInvoices(rows: InvoiceBackendRow[]): RecentInvoice[] {
  const out: RecentInvoice[] = []
  for (const inv of rows) {
    const status = deriveInvoiceStatus(inv, { cancelledAsNull: true })
    if (!status) continue
    out.push({
      id: inv.id,
      quotationId: inv.quotationId,
      clientId: inv.companyClientId,
      invoiceNo: inv.invoiceNo,
      client: inv.companyName,
      invoiceDate: inv.invoiceDate,
      dueDate: inv.dueDate ?? inv.invoiceDate,
      total: formatRupiah(toNum(inv.total ?? inv.subtotal)),
      status,
    })
    if (out.length === 5) break
  }
  return out
}
