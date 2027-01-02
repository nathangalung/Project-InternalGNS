import { fromSen, toSen } from "@/features/ledger/bills"
import { formErrors } from "@/lib/form-errors"
import { formatNumber, toNum } from "@/lib/format"
import { moneyFromStored } from "@/lib/money-input"
import type { PoCancelReturn, PoLineCoverage } from "@/types/api"

// A received line of a cancelled PO.
export type CancelLine = {
  id: number
  name: string
  qty: string
  purchaseNo: string
  vendorName: string
  // To the vendor, else into stock
  back: boolean
  refund: string
}

// Refund starts at cost plus PPN.
export function cancelLines(coverage: readonly PoLineCoverage[]): CancelLine[] {
  return coverage
    .filter((l) => l.kind === "goods")
    .flatMap((l) =>
      l.sources
        .filter((s) => s.purchaseStatus === "received" && toNum(s.qty) > 0)
        .map((s) => ({
          id: s.purchaseLineId ?? 0,
          name: l.itemName,
          qty: `${formatNumber(s.qty)} ${l.unitCode ?? ""}`.trim(),
          purchaseNo: s.purchaseNo ?? "",
          vendorName: s.vendorName ?? "",
          back: false,
          refund: moneyFromStored(fromSen(toSen(s.cost) + toSen(s.ppn))),
        })),
    )
}

// Lines going back to their vendor.
export function cancelReturns(lines: readonly CancelLine[]): PoCancelReturn[] {
  return lines
    .filter((l) => l.back)
    .map((l) => ({ purchaseLineId: l.id, refundAmount: l.refund || "0" }))
}

// Server return errors to their line.
export function returnErrors(err: unknown, returns: readonly PoCancelReturn[]) {
  const keys = returns.flatMap((_, i) => [
    `returns[${i}].refundAmount`,
    `returns[${i}].purchaseLineId`,
  ])
  const split = formErrors(
    err,
    ["reason", "documentKey", "refundNote", ...keys],
    "Gagal membatalkan PO.",
  )
  const lines: Record<number, string> = {}
  returns.forEach((r, i) => {
    const text = split.fields[keys[i * 2]] ?? split.fields[keys[i * 2 + 1]]
    if (text) lines[r.purchaseLineId] = text
  })
  const { reason, documentKey, refundNote } = split.fields
  return { reason, documentKey, refundNote, lines, banner: split.banner }
}
