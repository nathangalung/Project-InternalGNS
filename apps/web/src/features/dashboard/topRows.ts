import { formatNumber, formatPercent, formatRupiah, formatRupiahAxis, toNum } from "@/lib/format"
import type { DashboardBillRow, DashboardRankingRow, DashboardRankingSubject } from "@/types/api"
import type { Measure } from "./list-search"
import { changeText } from "./period"

// A ranked line, ready to draw.
export type TopRow = { id: number; name: string; figure: string; size: number; note: string }

const sentences = (...parts: (string | undefined | false)[]) =>
  parts
    .filter(Boolean)
    .map((p) => `${p}.`)
    .join(" ")

const count = (n: number, unit: string) => `${formatNumber(n)} ${unit}`

// Vendors have no profit of ours.
export function measureOf(subject: DashboardRankingSubject, measure: Measure): Measure {
  return subject === "vendor" && measure === "profit" ? "value" : measure
}

export function rankingRows(rows: DashboardRankingRow[], measure: Measure): TopRow[] {
  return rows.map((r) => {
    const value = toNum(r.value)
    const figures: Record<Measure, [number, string, string | undefined]> = {
      value: [value, formatRupiah(r.value), `${formatPercent(r.sharePct)} dari total`],
      profit: [
        toNum(r.profit),
        formatRupiah(r.profit),
        value > 0
          ? `Margin ${formatPercent(Math.round((toNum(r.profit) * 1000) / value) / 10)}`
          : undefined,
      ],
      po: [r.poCount, count(r.poCount, "PO"), count(r.quotationCount, "quotation")],
      quotation: [r.quotationCount, count(r.quotationCount, "quotation"), count(r.poCount, "PO")],
    }
    const [size, figure, detail] = figures[measure]
    const show = measure === "value" || measure === "profit" ? formatRupiahAxis : formatNumber
    const before = toNum(r.previous)
    const change =
      r.previous === undefined
        ? undefined
        : before === 0
          ? "Belum ada di periode sebelumnya"
          : changeText(size, before, show)
    return {
      id: r.id,
      name: r.unit ? `${r.name} (${r.unit})` : r.name,
      figure,
      size,
      note: sentences(detail, change),
    }
  })
}

// How much the 5 hold together.
export function shareText(rows: DashboardRankingRow[], measure: Measure): string | undefined {
  if (measure !== "value" || rows.length < 5) return undefined
  const share = rows.reduce((sum, r) => sum + (r.sharePct ?? 0), 0)
  return `Gabungan 5 teratas ${formatPercent(Math.round(share))} dari total.`
}

export function billRows(rows: DashboardBillRow[], noun: string): TopRow[] {
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    figure: formatRupiah(r.amount),
    size: toNum(r.amount),
    note: sentences(
      count(r.count, noun),
      `${formatPercent(r.sharePct)} dari total`,
      toNum(r.lateAmount) > 0 &&
        `Terlambat ${formatRupiah(r.lateAmount)}, paling lama ${formatNumber(r.daysLate)} hari`,
    ),
  }))
}
