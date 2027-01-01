import type { ItemRow, ItemSearchHit } from "@/types/api"

// Fields the katalog table shows.
export type CatalogRow = Pick<
  ItemRow,
  "id" | "name" | "impaCode" | "defaultUnitId" | "isActive" | "imageObjectKey"
>

// Search hits as table rows.
export function catalogRowsFromHits(hits: ItemSearchHit[]): CatalogRow[] {
  return hits.map((h) => ({
    id: h.id,
    name: h.name,
    impaCode: h.impaCode,
    defaultUnitId: h.defaultUnitId,
    isActive: h.isActive,
    imageObjectKey: h.imageObjectKey,
  }))
}

export type CatalogSource = "list" | "search" | "pending"

// Wait while input and query disagree.
export function catalogSource(live: string, debounced: string): CatalogSource {
  const wantsSearch = live.trim().length > 0
  const searching = debounced.length > 0
  if (wantsSearch !== searching) return "pending"
  return searching ? "search" : "list"
}
