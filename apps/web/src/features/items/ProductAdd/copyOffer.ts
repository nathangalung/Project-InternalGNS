import { normalizeImpa } from "@/lib/impa"
import type { MatchedItemWithVendor, MatchRowInput } from "@/types/generated"
import type { CatalogItem } from "./productAddForm"

// Coded requests match by code only.
export function copyRow(impaCode: string, name: string, qty: string, unit: string): MatchRowInput {
  const n = Number(qty)
  return {
    impaCode: normalizeImpa(impaCode),
    name: name.trim(),
    qty: Number.isFinite(n) ? n : 0,
    unit,
  }
}

// Matched item as a catalog pick.
export function matchedCatalog(m: MatchedItemWithVendor): CatalogItem {
  return {
    id: m.itemId,
    impaCode: m.impaCode ?? "",
    name: m.itemName,
    defaultUnitId: m.defaultUnitId,
  }
}

// Match sources that name the same item.
const EXACT_SOURCES = new Set(["IMPA_EXACT", "LEARNED_EXACT"])

// Look-alike matches ask the user to check.
export function copyNote(source: string, review?: string): string {
  if (review) return review
  if (source === "HISTORY")
    return "Memakai produk yang pernah ditawarkan untuk permintaan yang sama."
  if (EXACT_SOURCES.has(source)) return "Memakai produk katalog yang sama."
  return "Memakai produk katalog yang paling mirip. Periksa sebelum disimpan."
}
