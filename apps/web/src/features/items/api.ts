import { apiList, apiRequest, buildQuery, type PaginatedList } from "@/lib/api-client"
import type {
  AddVendorToItemInput,
  CreateItemInput,
  ItemGallery,
  ItemPriceHistoryRow,
  ItemQuotationRow,
  ItemRow,
  ItemSearchResponse,
  ItemVendorRow,
  LineRecommendation,
  MatchRowInput,
  MatchRowsInput,
  MatchRowsResponse,
  ObjectKeyInput,
  PresignDownload,
  PresignUpload,
  RenameItemInput,
  UpdateItemInput,
} from "@/types/api"
import type { ProductSortKey } from "./list-search"

export type { AddVendorToItemInput, UpdateItemInput } from "@/types/api"

export type ItemListParams = {
  q?: string
  isActive?: boolean
  unitId?: number
  sortBy?: ProductSortKey | "createdAt"
  sortDir?: "asc" | "desc"
  limit?: number
  offset?: number
}

export async function list(params: ItemListParams = {}): Promise<PaginatedList<ItemRow>> {
  const qs = buildQuery({
    q: params.q,
    isActive: params.isActive,
    unitId: params.unitId,
    sortBy: params.sortBy,
    sortDir: params.sortDir,
    limit: params.limit,
    offset: params.offset,
  })
  return apiList<ItemRow>({ path: `/items${qs ? `?${qs}` : ""}` })
}

export async function get(id: number): Promise<ItemRow> {
  return apiRequest<ItemRow>({ path: `/items/${id}` })
}

export async function update(id: number, input: UpdateItemInput): Promise<ItemRow> {
  return apiRequest<ItemRow>({
    path: `/items/${id}`,
    method: "PUT",
    body: input,
  })
}

// Rename only, filed documents keep theirs.
export async function rename(id: number, name: string): Promise<ItemRow> {
  return apiRequest<ItemRow>({
    path: `/items/${id}/rename`,
    method: "POST",
    body: { name } satisfies RenameItemInput,
  })
}

export type ItemSearchOptions = {
  minScore?: number
  limit?: number
  offset?: number
  isActive?: boolean
  unitId?: number
  // Relevance when absent
  sortBy?: ProductSortKey
  sortDir?: "asc" | "desc"
}

// Search items, vendor offers and history.
export async function searchItems(
  q: string,
  options: ItemSearchOptions = {},
): Promise<ItemSearchResponse> {
  const qs = buildQuery({
    q,
    minScore: options.minScore,
    limit: options.limit,
    offset: options.offset,
    isActive: options.isActive,
    unitId: options.unitId,
    sortBy: options.sortBy,
    sortDir: options.sortDir,
  })
  return apiRequest<ItemSearchResponse>({ path: `/items/search?${qs}` })
}

export async function matchRows(
  rows: MatchRowInput[],
  options: { minScore?: number; autoCreate?: boolean; clientId?: number } = {},
): Promise<MatchRowsResponse> {
  return apiRequest<MatchRowsResponse>({
    path: "/items/match-rows",
    method: "POST",
    body: {
      rows,
      minScore: options.minScore,
      autoCreate: options.autoCreate,
      clientId: options.clientId,
    } satisfies MatchRowsInput,
    savesNothing: !options.autoCreate,
  })
}

export async function listVendors(itemId: number): Promise<ItemVendorRow[]> {
  return apiRequest<ItemVendorRow[]>({ path: `/items/${itemId}/vendors` })
}

export async function addVendor(
  itemId: number,
  input: AddVendorToItemInput,
): Promise<ItemVendorRow> {
  return apiRequest<ItemVendorRow>({
    path: `/items/${itemId}/vendors`,
    method: "POST",
    body: input,
  })
}

export async function priceHistory(
  itemId: number,
  options: { limit?: number } = {},
): Promise<ItemPriceHistoryRow[]> {
  const qs = buildQuery({ limit: options.limit })
  return apiRequest<ItemPriceHistoryRow[]>({
    path: `/items/${itemId}/price-history${qs ? `?${qs}` : ""}`,
  })
}

export async function create(input: CreateItemInput): Promise<ItemRow> {
  return apiRequest<ItemRow>({
    path: "/items",
    method: "POST",
    body: input,
  })
}

export async function presignImageUpload(id: number, fileName: string): Promise<PresignUpload> {
  const qs = new URLSearchParams({ fileName }).toString()
  return apiRequest<PresignUpload>({ path: `/items/${id}/image/upload-url?${qs}` })
}

export async function presignImageDownload(id: number): Promise<PresignDownload> {
  return apiRequest<PresignDownload>({ path: `/items/${id}/image/download-url` })
}

// The product's photos, cover first.
export async function listImages(id: number): Promise<ItemGallery> {
  return apiRequest<ItemGallery>({ path: `/items/${id}/images` })
}

// Add an uploaded photo.
export async function addImage(id: number, objectKey: string): Promise<void> {
  await apiRequest<void>({
    path: `/items/${id}/images`,
    method: "POST",
    body: { objectKey } satisfies ObjectKeyInput,
  })
}

export async function deleteImage(id: number, imageId: number): Promise<void> {
  await apiRequest<void>({ path: `/items/${id}/images/${imageId}`, method: "DELETE" })
}

export async function setCoverImage(id: number, imageId: number): Promise<void> {
  await apiRequest<void>({ path: `/items/${id}/images/${imageId}/cover`, method: "PUT" })
}

// Line defaults per item, see fn_recommend_lines.
export async function recommend(
  itemIds: number[],
  clientId?: number,
  unitId?: number,
): Promise<LineRecommendation[]> {
  const qs = new URLSearchParams({ itemIds: itemIds.join(",") })
  if (unitId) qs.set("unitIds", itemIds.map(() => unitId).join(","))
  if (clientId) qs.set("clientId", String(clientId))
  return apiRequest<LineRecommendation[]>({ path: `/items/recommendations?${qs}` })
}

// The newest quotations, newest first.
export async function listRecentQuotations(id: number): Promise<ItemQuotationRow[]> {
  return apiRequest<ItemQuotationRow[]>({ path: `/items/${id}/quotations` })
}
