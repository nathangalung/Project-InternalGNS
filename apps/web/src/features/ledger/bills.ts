import { TONE } from "@/lib/badge-tone"
import { toNum } from "@/lib/format"
import type { ListSort } from "@/lib/list-search"
import type { BillState, PaymentRow, TaxKind } from "@/types/api"
import type { BillParams, BillSide, BillSort } from "./api"
import type { BillFilterValues, BillStateFilter } from "./list-search"

export const STATE_LABEL: Record<BillState, string> = {
  unpaid: "Belum Dibayar",
  partial: "Dibayar Sebagian",
  paid: "Lunas",
  over: "Lebih Bayar",
}

export const STATE_BADGE: Record<BillState, { bg: string; color: string }> = {
  unpaid: TONE.gray,
  partial: TONE.amber,
  paid: TONE.green,
  over: TONE.blue,
}

// A paid invoice leaves Piutang.
export const STATE_OPTIONS: Record<BillSide, readonly { value: BillStateFilter; label: string }[]> =
  {
    receivables: [
      { value: "open", label: "Semua Status" },
      { value: "unpaid", label: STATE_LABEL.unpaid },
      { value: "partial", label: STATE_LABEL.partial },
      { value: "over", label: STATE_LABEL.over },
    ],
    payables: [
      { value: "open", label: "Belum Selesai" },
      { value: "unpaid", label: STATE_LABEL.unpaid },
      { value: "partial", label: STATE_LABEL.partial },
      { value: "over", label: STATE_LABEL.over },
      { value: "paid", label: STATE_LABEL.paid },
      { value: "all", label: "Semua Status" },
    ],
  }

export const TAX_LABEL: Record<TaxKind, string> = {
  output: "PPN Keluaran",
  input: "PPN Masukan",
  input_return: "Retur PPN Masukan",
  withheld: "PPh Dipotong Klien",
}

// List state to API params.
export function billParams(
  q: string,
  f: BillFilterValues,
  sort: ListSort<BillSort> | null,
  page: { limit: number; offset: number },
): BillParams {
  return {
    q: q || undefined,
    state: f.state === "all" ? undefined : f.state === "open" ? "unpaid,partial,over" : f.state,
    late: f.late ? 1 : undefined,
    sortBy: sort?.key,
    sortDir: sort?.dir,
    ...page,
  }
}

export function lateText(daysLate: number): string {
  return daysLate > 0 ? `Terlambat ${daysLate} hari` : ""
}

// Whole sen, exact sums.
export const toSen = (v: string | number | null | undefined) => Math.round(toNum(v) * 100)
export const fromSen = (n: number) => (n / 100).toFixed(2)

// Still owed, null total when cancelled.
export function remaining(
  side: BillSide,
  total: string | null,
  payments: readonly PaymentRow[],
): string {
  // PPh went to the state, not us.
  const withheld = total !== null
  const inward = side === "receivables" ? 1 : -1
  const paid = payments.reduce(
    (sum, p) =>
      sum +
      (p.direction === "in" ? inward : -inward) * toSen(p.amount) +
      (withheld ? toSen(p.pphAmount) : 0),
    0,
  )
  return fromSen(toSen(total) - paid)
}

// An invoice or nota to pay.
export type Bill = {
  side: BillSide
  id: number
  no: string
  party: string
  // Below 0, money must go back
  due: string
  rowVersion: number
  // Earliest payment day
  since?: string
}
