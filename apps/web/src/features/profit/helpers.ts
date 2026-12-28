import { formatPercent, toNum } from "@/lib/format"
import type { ListSort } from "@/lib/list-search"
import type { ProfitParams } from "./api"
import type { ProfitFilterValues, ProfitSort } from "./list-search"

export function profitLabel(isActual: boolean): string {
  return isActual ? "Aktual" : "Estimasi"
}

export function coveredNote(covered: number, total: number): string {
  if (total === 0) return "PO ini tidak punya barang yang perlu dibeli."
  return `${covered} dari ${total} barang sudah lengkap tercatat.`
}

// Badge colours per profit label.
export function profitBadge(isActual: boolean): { bg: string; color: string } {
  return isActual ? { bg: "#DCFCE7", color: "#166534" } : { bg: "#FEF3C7", color: "#92400E" }
}

const sen = (v: string) => BigInt(Math.round(toNum(v) * 100))

// Exact ROUND(margin, 2).
export function estimatedMargin(p: {
  salesValue: string
  estimatedProfit: string
}): number | undefined {
  const sales = sen(p.salesValue)
  if (sales <= 0n) return undefined
  const profit = sen(p.estimatedProfit)
  const n = (profit < 0n ? -profit : profit) * 10000n
  // Half away from zero
  const q = n / sales + ((n % sales) * 2n >= sales ? 1n : 0n)
  return Number(profit < 0n ? -q : q) / 100 || 0
}

export function marginText(pct: string | number | undefined): string {
  return pct === undefined ? "-" : formatPercent(pct)
}

// List state to API params.
export function profitParams(
  f: ProfitFilterValues,
  sort: ListSort<ProfitSort> | null,
  page?: { limit: number; offset: number },
): ProfitParams {
  const out: ProfitParams = {
    dateFrom: f.dateFrom || undefined,
    dateTo: f.dateTo || undefined,
    clientId: f.clientId ?? undefined,
    label: f.label === "all" ? undefined : f.label,
    sortBy: sort?.key,
    sortDir: sort?.dir,
    ...page,
  }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined))
}
