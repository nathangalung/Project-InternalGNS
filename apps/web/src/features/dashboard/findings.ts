import { formatNumber, formatPercent, formatRupiah, toNum } from "@/lib/format"
import type {
  DashboardBills,
  DashboardFindingRecord,
  DashboardFindings,
  DashboardRankingRow,
  DashboardSummary,
} from "@/types/api"

export type FindingLink =
  | { kind: "client" | "product"; id: number; label: string }
  | { kind: "profitRanking" | "receivables"; label: string }

// What the figures mean, and the next step.
export type Finding = {
  key: string
  title: string
  text: string
  links: FindingLink[]
  // Records beyond the links.
  rest?: number
}

// A single name this large is a risk.
const CONCENTRATION_PCT = 40
const MARGIN_DROP_POINTS = 3

// Profit per rupiah sold, in percent.
export function marginPct(s: DashboardSummary | undefined): number | undefined {
  const sales = toNum(s?.totalSales)
  return sales > 0 ? Math.round((toNum(s?.totalSalesProfit) * 1000) / sales) / 10 : undefined
}

const recordLinks = (kind: "client" | "product", rows: DashboardFindingRecord[]): FindingLink[] =>
  rows.map((r) => ({ kind, id: r.id, label: r.name }))

// Sales findings, costliest first.
export function salesFindings({
  summary,
  previous,
  clients,
  followUps,
}: {
  summary?: DashboardSummary
  previous?: DashboardSummary
  clients?: DashboardRankingRow[]
  followUps?: DashboardFindings
}): Finding[] {
  const out: Finding[] = []
  const now = marginPct(summary)
  const before = marginPct(previous)
  if (now !== undefined && before !== undefined && before - now >= MARGIN_DROP_POINTS) {
    out.push({
      key: "margin_down",
      title: `Margin Turun dari ${formatPercent(before)} ke ${formatPercent(now)}`,
      text: "Laba estimasi dari tiap rupiah penjualan lebih kecil dari periode sebelumnya. Cek harga jual barang yang penjualannya besar tetapi labanya tipis.",
      links: [{ kind: "profitRanking", label: "Urutkan Menurut Laba" }],
    })
  }
  const top = clients?.[0]
  if (top && (top.sharePct ?? 0) >= CONCENTRATION_PCT) {
    out.push({
      key: "client_concentration",
      title: `Penjualan Bergantung pada ${top.name}`,
      text: `Klien ini menyumbang ${formatPercent(top.sharePct)} nilai penjualan. Kalau berhenti memesan, penjualan turun sebesar itu. Jaga hubungannya dan tambah pesanan dari klien lain.`,
      links: [{ kind: "client", id: top.id, label: top.name }],
    })
  }
  const stopped = followUps?.clientsStopped ?? []
  if (stopped.length > 0) {
    out.push({
      key: "clients_stopped",
      title: `Ada ${formatNumber(stopped[0].total)} Klien yang Berhenti Memesan`,
      text: "Pernah memesan 2 kali atau lebih dalam 1 tahun terakhir, tetapi tidak ada PO baru lebih dari 60 hari. Hubungi narahubungnya.",
      links: recordLinks("client", stopped),
      rest: stopped[0].total - stopped.length,
    })
  }
  const unsold = followUps?.productsNeverOrdered ?? []
  if (unsold.length > 0) {
    out.push({
      key: "products_never_ordered",
      title: `Ada ${formatNumber(unsold[0].total)} Produk Sering Ditawarkan tetapi Belum Pernah Dipesan`,
      text: "Masuk 3 quotation atau lebih dalam 1 tahun terakhir tanpa jadi PO. Bandingkan harga jualnya dengan harga pasar sebelum ditawarkan lagi.",
      links: recordLinks("product", unsold),
      rest: unsold[0].total - unsold.length,
    })
  }
  return out
}

// Money findings, the shortage first.
export function billFindings(bills: DashboardBills | undefined): Finding[] {
  const out: Finding[] = []
  const cash = bills?.outlook
  const short = cash ? toNum(cash.payable) - toNum(cash.balance) - toNum(cash.receivable) : 0
  if (cash && toNum(cash.payable) > 0 && short > 0) {
    out.push({
      key: "cash_short",
      title: `Kas Bisa Kurang ${formatRupiah(short)} dalam 30 Hari`,
      text: "Saldo dan piutang yang jatuh tempo belum cukup untuk membayar hutang yang jatuh tempo. Tagih piutang lebih dulu atau minta tambahan tempo ke vendor.",
      links: [{ kind: "receivables", label: "Buka Piutang" }],
    })
  }
  const top = bills?.receivables[0]
  if (top && top.sharePct >= CONCENTRATION_PCT && toNum(top.lateAmount) > 0) {
    out.push({
      key: "debtor_concentration",
      title: `Piutang Terbesar Ada di ${top.name}`,
      text: `Klien ini memegang ${formatPercent(top.sharePct)} piutang, dan ${formatRupiah(top.lateAmount)} sudah terlambat sampai ${formatNumber(top.daysLate)} hari. Tagih klien ini lebih dulu.`,
      links: [{ kind: "client", id: top.id, label: top.name }],
    })
  }
  return out
}
