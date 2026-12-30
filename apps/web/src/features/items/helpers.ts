import { ApiError } from "@/lib/api-client"
import { errorMessage } from "@/lib/errors"
import type {
  AdvancedSearchHit,
  AdvancedSearchResponse,
  AdvancedSearchTier,
  ItemImpaHolder,
  ItemImpaTakenProblem,
  ItemRow,
} from "@/types/api"

// No server unit filter, so scan here.
export const KATALOG_UNIT_SCAN_LIMIT = 200

// Fields the katalog table shows.
export type KatalogRow = Pick<
  ItemRow,
  "id" | "name" | "impaCode" | "defaultUnitId" | "isActive" | "imageObjectKey"
>

// Search hits as table rows.
export function katalogRowsFromHits(hits: AdvancedSearchHit[]): KatalogRow[] {
  return hits.map((h) => ({
    id: h.id,
    name: h.name,
    impaCode: h.impaCode,
    defaultUnitId: h.defaultUnitId,
    isActive: h.isActive,
    imageObjectKey: h.imageObjectKey,
  }))
}

// What the Katalog asks for.
export type KatalogSearchPlan = {
  limit: number
  offset: number
  // Unit filter pages here
  clientPage: boolean
}

// Server page, or unit scan.
export function katalogSearchPlan(
  unitId: number | undefined,
  startIndex: number,
  itemsPerPage: number,
): KatalogSearchPlan {
  if (unitId === undefined) {
    return { limit: itemsPerPage, offset: startIndex, clientPage: false }
  }
  return { limit: KATALOG_UNIT_SCAN_LIMIT, offset: 0, clientPage: true }
}

export type KatalogSearchView = {
  // Hits on the current page
  hits: AdvancedSearchHit[]
  total: number
  counts: Partial<Record<AdvancedSearchTier, number>>
  // Only the scan was filtered
  capped: boolean
}

// Page, total and tier counts.
export function katalogSearchView(
  data: AdvancedSearchResponse | undefined,
  plan: KatalogSearchPlan,
  unitId: number | undefined,
  startIndex: number,
  itemsPerPage: number,
): KatalogSearchView {
  if (!data) return { hits: [], total: 0, counts: {}, capped: false }
  if (!plan.clientPage) {
    return { hits: data.hits, total: data.total, counts: data.counts, capped: false }
  }
  const matched = data.hits.filter((h) => h.defaultUnitId === unitId)
  const counts: Partial<Record<AdvancedSearchTier, number>> = {}
  for (const h of matched) counts[h.tier] = (counts[h.tier] ?? 0) + 1
  return {
    hits: matched.slice(startIndex, startIndex + itemsPerPage),
    total: matched.length,
    counts,
    capped: data.total > data.hits.length,
  }
}

export type KatalogSource = "list" | "search" | "pending"

// Wait while input and query disagree.
export function katalogSource(live: string, debounced: string): KatalogSource {
  const wantsSearch = live.trim().length > 0
  const searching = debounced.length > 0
  if (wantsSearch !== searching) return "pending"
  return searching ? "search" : "list"
}

// Two-letter product initials.
export function productInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "?"
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

// Vendor initials, PT dropped.
export function vendorInitials(name: string): string {
  const out = name
    .replace(/^PT\.?\s+/i, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join("")
    .toUpperCase()
  return out || "?"
}

// Taken IMPA code is 422 on impaCode.
export const ITEM_FIELDS = ["name", "impaCode", "defaultUnitId", "kind"] as const
export type ItemField = (typeof ITEM_FIELDS)[number]

// One problem-body field error.
export function apiFieldError(err: unknown, key: string): string | undefined {
  if (!(err instanceof ApiError)) return undefined
  const v = err.body?.fields?.[key]?.trim()
  return v ? v : undefined
}

// Taken IMPA code problem.
export const IMPA_TAKEN_CODE = "impa_taken"

// Holder of a taken code, else null.
export function impaTakenHolder(err: unknown): ItemImpaHolder | null {
  if (!(err instanceof ApiError) || err.status !== 422) return null
  const body: Partial<ItemImpaTakenProblem> | null = err.body
  if (body?.code !== IMPA_TAKEN_CODE) return null
  return body.impaHolder ?? null
}

export type AddVendorError = { field?: string; form?: string }

// Vendor errors go under the picker.
export function addVendorError(err: unknown): AddVendorError {
  const field = apiFieldError(err, "vendorId")
  if (field) return { field }
  if (err instanceof ApiError && err.status === 404) {
    return { field: "Vendor tidak ditemukan. Pilih vendor lain." }
  }
  return { form: errorMessage(err, "Gagal menambah vendor.") }
}

// Bad address goes under the link input.
export function storeLinkError(err: unknown): AddVendorError {
  const field = apiFieldError(err, "productUrl")
  if (field) return { field }
  const vendor = apiFieldError(err, "vendorId")
  if (vendor) return { form: vendor }
  if (err instanceof ApiError && err.status === 404) return { form: "Vendor tidak ditemukan." }
  const msg = err instanceof Error ? err.message.trim() : ""
  return { form: msg || "Gagal menyimpan link produk." }
}

// Trimmed link, null clears, undefined skips.
export function storeLinkBody(
  typed: string,
  stored: string | undefined,
): string | null | undefined {
  const next = typed.trim()
  const prev = stored?.trim() ?? ""
  if (next === prev) return undefined
  return next || null
}

// Exact name match, any case.
export function findVendorByName<T extends { name: string }>(
  rows: readonly T[],
  name: string,
): T | undefined {
  const target = name.trim().toLocaleLowerCase("id-ID")
  if (!target) return undefined
  return rows.find((r) => r.name.trim().toLocaleLowerCase("id-ID") === target)
}

// Product kinds, items_kind_check mirrors.
export const ITEM_KINDS = [
  { value: "goods", label: "Barang" },
  { value: "service", label: "Jasa" },
  { value: "delivery", label: "Pengiriman" },
] as const
export type ItemKind = (typeof ITEM_KINDS)[number]["value"]

// Only Pengiriman may cost nothing.
export function costMissing(cost: number | null, kind?: string): boolean {
  if (cost === null) return true
  return !(cost > 0 || (cost === 0 && kind === "delivery"))
}

// Blank, or a refused zero, is null.
export function storedCost(cost: string | null | undefined, kind?: string): number | null {
  const n = cost === null || cost === undefined || cost === "" ? null : Number(cost)
  return costMissing(n, kind) ? null : n
}

export const ZERO_COST_ERROR = "Harga beli harus lebih dari 0. Hanya Pengiriman yang boleh 0."

export const ITEM_KIND_HINT =
  "Jasa dan Pengiriman masuk Coretax sebagai jasa. Pengiriman tidak ikut invoice PO yang juga berisi barang atau jasa, tagih lewat quotation tersendiri."
