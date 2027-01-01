import { formatDate, formatRupiah } from "@/lib/format"
import type { CashEntryValues, CashHistoryAction, CashHistoryEntry } from "@/types/api"
import { DIRECTION_LABEL } from "./entryForm"

// History action names.
export const HISTORY_ACTION_LABEL: Record<CashHistoryAction, string> = {
  create: "Dibuat",
  update: "Diubah",
  delete: "Dihapus",
}

// Fields in form order.
const HISTORY_FIELDS: [keyof CashEntryValues, string][] = [
  ["entryDate", "Tanggal"],
  ["direction", "Jenis"],
  ["accountName", "Rekening"],
  ["category", "Kategori"],
  ["amount", "Jumlah"],
  ["description", "Keterangan"],
]

// A field as users read it.
function shownValue(key: keyof CashEntryValues, v: CashEntryValues): string {
  if (key === "amount") return formatRupiah(v.amount)
  if (key === "direction") return DIRECTION_LABEL[v.direction] ?? v.direction
  if (key === "entryDate") return formatDate(v.entryDate)
  return v[key] ?? "-"
}

// What an edit changed, field by field.
export function historyChanges(e: Pick<CashHistoryEntry, "before" | "after">): string[] {
  const { before, after } = e
  if (!before || !after) return []
  return HISTORY_FIELDS.filter(([k]) => before[k] !== after[k]).map(
    ([k, label]) => `${label}: ${shownValue(k, before)} menjadi ${shownValue(k, after)}`,
  )
}

// A deleted entry as text.
export function deletedSummary(v: CashEntryValues | undefined): string {
  if (!v) return ""
  return `${DIRECTION_LABEL[v.direction] ?? v.direction} ${formatRupiah(v.amount)}, ${v.category}`
}
