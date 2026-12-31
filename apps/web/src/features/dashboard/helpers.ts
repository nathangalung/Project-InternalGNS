import { linkOptions } from "@tanstack/react-router"
import { monthRange, yearRange } from "@/lib/chart"
import { addDays } from "@/lib/date-range"
import { formatDate, formatNumber, formatRupiah, toNum } from "@/lib/format"
import {
  deriveInvoiceStatus,
  type InvoiceStatus,
  type QuotationStatusLabel,
  quotationBadge,
  quotationStatusLabel,
} from "@/lib/status"
import type {
  DashboardStatusCount,
  DashboardTask,
  InvoiceBackendRow,
  QuotationListRow,
} from "@/types/api"

// Shared revenue name, booked on DPP.
export const REVENUE_LABEL = "Pendapatan (DPP)"

export type DashboardFilterValues = {
  year: number
  month: number | null // 0-based month, null is whole year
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

// Same days, one year or month earlier.
export function previousSpan({ year, month }: DashboardFilterValues, today: string): Period | null {
  const now = month === null ? yearRange(year) : monthRange(year, month)
  const last =
    month === null
      ? yearRange(year - 1)
      : monthRange(month === 0 ? year - 1 : year, (month + 11) % 12)
  if (today < now.from) return null
  if (today >= now.to) return last
  const elapsed = (Date.parse(today) - Date.parse(now.from)) / 86_400_000 + 1
  const cut = addDays(last.from, elapsed)
  return cut > last.to ? last : { from: last.from, to: cut }
}

// "Naik 12%" against the span before.
export function changeText(now: number, before: number): string {
  if (now === before) return "Tetap"
  if (before === 0) return now > 0 ? "Naik dari 0" : "Turun dari 0"
  const pct = Math.round((Math.abs(now - before) / Math.abs(before)) * 100)
  const word = now > before ? "Naik" : "Turun"
  return pct === 0 ? `${word} kurang dari 1%` : `${word} ${formatNumber(pct)}%`
}

type TaskTone = "red" | "amber" | "plain"

export const TASK_TONE: Record<TaskTone, string> = {
  red: "border-error/30 bg-error/10 text-red-800",
  amber: "border-warning/30 bg-warning/10 text-accent-900",
  plain: "border-dark-200 bg-white text-dark-900",
}

// What each API task opens.
const taskViews = (today: string) => ({
  receivables_late: {
    label: "Invoice Terlambat Dibayar",
    hint: "Hubungi klien, lalu catat pembayarannya.",
    tone: "red" as TaskTone,
    link: linkOptions({ to: "/receivables", search: { late: 1 } }),
  },
  payables_late: {
    label: "Hutang Vendor Lewat Jatuh Tempo",
    hint: "Bayar vendor, lalu catat pembayarannya.",
    tone: "red" as TaskTone,
    link: linkOptions({ to: "/payables", search: { late: 1 } }),
  },
  invoices_due_soon: {
    label: "Invoice Segera Jatuh Tempo",
    hint: "Jatuh tempo dalam 7 hari ke depan.",
    tone: "amber" as TaskTone,
    link: linkOptions({ to: "/invoices", search: dueSoonSearch(today) }),
  },
  invoices_awaiting: {
    label: "Invoice Menunggu Pengganti",
    hint: "Invoice lama sudah dibatalkan. Terbitkan penggantinya.",
    tone: "amber" as TaskTone,
    link: linkOptions({ to: "/invoices", search: { awaiting: 1 } }),
  },
  notas_late: {
    label: "Pembelian Terlambat Tiba",
    hint: "Lewat dari perkiraan tiba. Tanyakan ke vendor.",
    tone: "red" as TaskTone,
    link: linkOptions({ to: "/purchases/notas", search: { status: "late" } }),
  },
  lines_to_order: {
    label: "Barang PO Belum Dipesan",
    hint: "Buat pembeliannya ke vendor.",
    tone: "amber" as TaskTone,
    link: linkOptions({ to: "/purchase-needs" }),
  },
  notas_without_file: {
    label: "Pembelian Belum Ada Nota",
    hint: "Unggah nota dari vendor.",
    tone: "plain" as TaskTone,
    link: linkOptions({ to: "/purchases/notas", search: { nofile: 1 } }),
  },
})

// Tasks with work, server order.
export function openTasks(tasks: DashboardTask[], today: string) {
  const views = new Map(Object.entries(taskViews(today)))
  return tasks.flatMap((t) => {
    const view = views.get(t.key)
    return view && t.count > 0 ? [{ ...t, ...view }] : []
  })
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
  quotationId?: number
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
