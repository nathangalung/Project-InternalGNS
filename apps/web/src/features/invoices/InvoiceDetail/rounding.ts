import { formatRupiah, toNum } from "@/lib/format"
import type { InvoiceBackendRow } from "@/types/api"

// Totals may move by less than this.
const MAX_ROUNDING = 1000

// Mirrors fn_invoice_round.
export function roundingProblem(
  inv: Pick<InvoiceBackendRow, "total" | "rounding">,
  total: string,
): string | null {
  if (!total) return "Isi total yang benar."
  const original = toNum(inv.total) - toNum(inv.rounding)
  if (toNum(total) > 0 && Math.abs(toNum(total) - original) < MAX_ROUNDING) return null
  return `Selisih dari total asli ${formatRupiah(original)} harus di bawah ${formatRupiah(MAX_ROUNDING)}. Untuk selisih lebih besar, batalkan invoice lalu terbitkan pengganti.`
}
