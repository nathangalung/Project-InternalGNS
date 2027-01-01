import { formatNumber, poName, toNum } from "@/lib/format"
import type { PurchaseNeedRow, PurchaseRow } from "@/types/api"
import type { LineForm, PurchaseFormValues } from "./purchaseInput"

// Client PO by number.
export function poLabel(poNumber: string | undefined): string {
  return poNumber ? poName(poNumber) : "Belum ada No. PO"
}

// Which PO line it buys.
export function poLine(poNumber?: string, lineNumber?: number, clientName?: string): string {
  const no = lineNumber === undefined ? "" : ` No. ${lineNumber}`
  return [`${poLabel(poNumber)}${no}`, clientName].filter(Boolean).join(", ")
}

// Untuk option text.
export function needLabel(n: PurchaseNeedRow): string {
  const base = `${poLine(n.poNumber, n.lineNumber, n.clientName)}, sisa ${formatNumber(n.needQty)} ${n.unitCode}`
  return toNum(n.orderedQty) > 0
    ? `${base}, dipesan ${formatNumber(n.orderedQty)} ${n.unitCode}`
    : base
}

// Under a need's qty.
export function needParts(n: PurchaseNeedRow): string {
  return [
    `dari ${formatNumber(n.qty)}`,
    toNum(n.coveredQty) > 0 && `sudah ada ${formatNumber(n.coveredQty)}`,
    toNum(n.orderedQty) > 0 && `dipesan ${formatNumber(n.orderedQty)}`,
  ]
    .filter(Boolean)
    .join(", ")
}

export type NeedGroup = {
  // Null without a known vendor
  vendorId: number | null
  vendorName: string
  rows: PurchaseNeedRow[]
}

// A nota per vendor, unknown last.
export function groupNeeds(rows: PurchaseNeedRow[]): NeedGroup[] {
  const groups = new Map<number | null, NeedGroup>()
  for (const n of rows) {
    const vendorId = n.vendorId ?? null
    const g = groups.get(vendorId)
    if (g) g.rows.push(n)
    else groups.set(vendorId, { vendorId, vendorName: n.vendorName ?? "", rows: [n] })
  }
  return [...groups.values()].sort((a, b) => Number(!a.vendorId) - Number(!b.vendorId))
}

// Nothing left to type.
export function isReadyGroup(g: NeedGroup): boolean {
  return g.vendorId !== null && g.rows.length > 0 && g.rows.every((n) => toNum(n.unitCost) > 0)
}

// PO lines another nota already ordered.
export function orderedElsewhere(
  form: PurchaseFormValues,
  needs: PurchaseNeedRow[],
  stored?: PurchaseRow,
): string | null {
  const names = needs.flatMap((n) => {
    const own = (stored?.lines ?? [])
      .filter((l) => l.poItemId === n.poItemId)
      .reduce((sum, l) => sum + toNum(l.poQty), 0)
    const typed = form.lines
      .filter((l) => l.poItemId === n.poItemId)
      .reduce((sum, l) => sum + toNum(l.qty), 0)
    const elsewhere = toNum(n.orderedQty) - own
    const left = toNum(n.qty) - toNum(n.coveredQty) - elsewhere
    return elsewhere > 0 && typed > left
      ? [`${n.itemName} (${formatNumber(elsewhere)} ${n.unitCode})`]
      : []
  })
  if (names.length === 0) return null
  return `Sudah dipesan di nota lain: ${names.join(", ")}. Simpan sekali lagi kalau memang mau membeli lebih.`
}

// Lines whose need fell since shown.
export function needsChanged(shown: PurchaseNeedRow[], now: PurchaseNeedRow[]): string | null {
  const names = shown
    .filter((n) => toNum(now.find((x) => x.poItemId === n.poItemId)?.needQty) < toNum(n.needQty))
    .map((n) => n.itemName)
  if (names.length === 0) return null
  return `Kebutuhan barang ini baru berubah: ${names.join(", ")}. Tekan Buat Nota sekali lagi kalau tetap mau membeli.`
}

// Same product and unit needs.
export function targetOptions(
  line: LineForm,
  needs: PurchaseNeedRow[],
): { value: number; label: string }[] {
  const out: { value: number; label: string }[] = []
  if (line.poItemId !== null && line.poLabel) {
    out.push({ value: line.poItemId, label: line.poLabel })
  }
  for (const n of needs) {
    if (n.itemId !== line.itemId || n.unitId !== line.unitId) continue
    if (out.some((o) => o.value === n.poItemId)) continue
    out.push({ value: n.poItemId, label: needLabel(n) })
  }
  return out
}
