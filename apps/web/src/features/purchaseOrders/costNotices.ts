import type { UnitIndex } from "@/features/units/match"
import { formatNumber, toNum } from "@/lib/format"
import type { PoLineCoverage } from "@/types/api"
import { type PoEditLine, unitIdOf } from "./adapters"

// Mirrors fn_po_line_cost_state.live.
export function hasLiveCost(c: PoLineCoverage): boolean {
  return toNum(c.receivedQty) + toNum(c.orderedQty) + toNum(c.takenQty) > 0
}

// What fn_update_po_items refuses for costs.
export function costNotices(
  lines: PoEditLine[],
  coverage: PoLineCoverage[] | undefined,
  unitByText: UnitIndex,
): string[] {
  const out: string[] = []
  for (const c of coverage ?? []) {
    if (!hasLiveCost(c)) continue
    // Only stored lines keep ids.
    const pos = lines.findIndex((l) => l.source && l.id === c.poItemId)
    if (pos < 0) {
      out.push(
        `Baris ${c.lineNumber} ${c.itemName} sudah punya pembelian atau stok yang diambil. Pindahkan ke stok dulu sebelum menghapus barisnya.`,
      )
      continue
    }
    const line = lines[pos]
    if (line.itemId !== c.itemId || unitIdOf(line, unitByText) !== line.source?.unitId) {
      out.push(
        `Produk atau satuan baris ${pos + 1} tidak bisa diganti karena sudah punya pembelian atau stok yang diambil. Pindahkan ke stok dulu.`,
      )
    }
    const covered = toNum(c.receivedQty) + toNum(c.takenQty)
    if (line.jumlah < covered) {
      const qty = [formatNumber(covered), c.unitCode].filter(Boolean).join(" ")
      out.push(
        `Jumlah baris ${pos + 1} tidak boleh kurang dari yang sudah dibeli atau diambil dari stok (${qty}).`,
      )
    }
  }
  return out
}
