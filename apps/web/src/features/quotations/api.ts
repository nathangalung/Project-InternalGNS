import {
  apiList,
  apiRequest,
  buildQuery,
  downloadPdf,
  downloadXlsx,
  openStream,
  type PaginatedList,
  postForm,
} from "@/lib/api-client"
import type {
  MatchRowInput,
  QuotationAddLinesInput,
  QuotationClientInput,
  QuotationContactInput,
  QuotationCreated,
  QuotationCreateInput,
  QuotationDetail,
  QuotationHeaderInput,
  QuotationItemInput,
  QuotationItemRequestCreateInput,
  QuotationItemRequestRow,
  QuotationItemRequestUpdateInput,
  QuotationLineCheckInput,
  QuotationLineMoveInput,
  QuotationLineOfferInput,
  QuotationLinesAdded,
  QuotationListParams,
  QuotationListRow,
  QuotationLockGranted,
  QuotationLockInput,
  QuotationReviseInput,
  QuotationRevisionRow,
  QuotationRfqRows,
  QuotationSendInput,
  QuotationStatus,
  QuotationStatusCount,
  QuotationStatusInput,
} from "@/types/api"

function buildListQuery(params: QuotationListParams): string {
  const { statuses, ...rest } = params
  return buildQuery({ ...rest, status: statuses })
}

export async function list(
  params: QuotationListParams = {},
): Promise<PaginatedList<QuotationListRow>> {
  const qs = buildListQuery(params)
  return apiList<QuotationListRow>({
    path: `/quotations${qs ? `?${qs}` : ""}`,
  })
}

// Filtered list XLSX download.
export function exportXlsx(params: QuotationListParams = {}): Promise<void> {
  const qs = buildListQuery(params)
  return downloadXlsx(`/quotations/export.xlsx${qs ? `?${qs}` : ""}`, "quotation-export.xlsx")
}

// Quotation PDF, safe filename.
export function downloadPdfFile(id: number, quotationNo: string): Promise<void> {
  const safe = quotationNo.replace(/[^A-Za-z0-9._-]/g, "_")
  return downloadPdf(`/quotations/${id}/pdf`, `${safe}.pdf`)
}

// API parses .xlsx or .csv rows.
export async function parseRfq(file: File): Promise<MatchRowInput[]> {
  const form = new FormData()
  form.append("file", file)
  const res = await postForm<QuotationRfqRows>("/quotations/rfq", form)
  return res.rows
}

export async function stats(): Promise<QuotationStatusCount[]> {
  return apiRequest<QuotationStatusCount[]>({ path: "/quotations/stats" })
}

export async function get(id: number): Promise<QuotationDetail> {
  return apiRequest<QuotationDetail>({ path: `/quotations/${id}` })
}

export async function create(input: QuotationCreateInput): Promise<QuotationCreated> {
  return apiRequest<QuotationCreated>({
    path: "/quotations",
    method: "POST",
    body: input,
  })
}

// Held parts refuse others with edit_locked.

// Claim or renew a part.
export async function lockPart(
  id: number,
  part: string,
  renew = false,
): Promise<QuotationLockGranted> {
  return apiRequest<QuotationLockGranted>({
    path: `/quotations/${id}/locks`,
    method: "POST",
    body: { part, ...(renew && { renew }) } satisfies QuotationLockInput,
    savesNothing: true,
  })
}

// Keepalive frees parts on pagehide.
export async function unlockPart(id: number, part: string, keepalive = false): Promise<void> {
  await apiRequest<void>({
    path: `/quotations/${id}/locks/${encodeURIComponent(part)}`,
    method: "DELETE",
    ...(keepalive && { keepalive }),
  })
}

// Without beforeLineId they go last.
export async function addLines(
  id: number,
  items: QuotationItemInput[],
  beforeLineId?: number,
): Promise<number[]> {
  const res = await apiRequest<QuotationLinesAdded>({
    path: `/quotations/${id}/lines`,
    method: "POST",
    body: { items, beforeLineId } satisfies QuotationAddLinesInput,
  })
  return res.ids
}

export async function moveLine(id: number, lineId: number, position: number): Promise<void> {
  await apiRequest<void>({
    path: `/quotations/${id}/lines/${lineId}/position`,
    method: "PATCH",
    body: { position } satisfies QuotationLineMoveInput,
  })
}

export async function updateLine(
  id: number,
  lineId: number,
  item: QuotationItemInput,
): Promise<void> {
  await apiRequest<void>({ path: `/quotations/${id}/lines/${lineId}`, method: "PUT", body: item })
}

export async function setLineOffer(
  id: number,
  lineId: number,
  isAvailable: boolean,
): Promise<void> {
  await apiRequest<void>({
    path: `/quotations/${id}/lines/${lineId}/offer`,
    method: "PATCH",
    body: { isAvailable } satisfies QuotationLineOfferInput,
  })
}

export async function setLineChecked(
  id: number,
  lineId: number,
  isChecked: boolean,
): Promise<void> {
  await apiRequest<void>({
    path: `/quotations/${id}/lines/${lineId}/check`,
    method: "PATCH",
    body: { isChecked } satisfies QuotationLineCheckInput,
  })
}

export async function deleteLine(id: number, lineId: number): Promise<void> {
  await apiRequest<void>({ path: `/quotations/${id}/lines/${lineId}`, method: "DELETE" })
}

// Replaces every field, build with headerInput.
export async function updateHeader(id: number, input: QuotationHeaderInput): Promise<void> {
  await apiRequest<void>({ path: `/quotations/${id}/header`, method: "PUT", body: input })
}

// Change notices for a draft.
export function openEvents(id: number, signal: AbortSignal): Promise<Response> {
  return openStream(`/quotations/${id}/events`, signal)
}

// Moves carry the version the user saw.
export async function changeStatus(
  id: number,
  status: QuotationStatus,
  rowVersion: number,
  note?: string,
): Promise<void> {
  await apiRequest<void>({
    path: `/quotations/${id}/status`,
    method: "PATCH",
    body: { status, note } satisfies QuotationStatusInput,
    headers: { "If-Match": String(rowVersion) },
  })
}

export async function send(id: number, rowVersion: number, note?: string): Promise<void> {
  await apiRequest<void>({
    path: `/quotations/${id}/send`,
    method: "POST",
    body: note ? ({ note } satisfies QuotationSendInput) : undefined,
    headers: { "If-Match": String(rowVersion) },
  })
}

// Only sent quotations, original gets frozen.
export async function revise(
  id: number,
  rowVersion: number,
  note?: string,
): Promise<QuotationCreated> {
  return apiRequest<QuotationCreated>({
    path: `/quotations/${id}/revise`,
    method: "POST",
    body: (note ? { note } : {}) satisfies QuotationReviseInput,
    headers: { "If-Match": String(rowVersion) },
  })
}

export async function updateQuotationContact(id: number, contactId: number): Promise<void> {
  await apiRequest<void>({
    path: `/quotations/${id}/contact`,
    method: "PATCH",
    body: { contactId } satisfies QuotationContactInput,
  })
}

// Caller holds the header claim.
export async function changeClient(id: number, input: QuotationClientInput): Promise<void> {
  await apiRequest<void>({ path: `/quotations/${id}/client`, method: "PATCH", body: input })
}

export async function listRevisions(id: number): Promise<QuotationRevisionRow[]> {
  return apiRequest<QuotationRevisionRow[]>({ path: `/quotations/${id}/revisions` })
}

export async function listRequests(quotationId: number): Promise<QuotationItemRequestRow[]> {
  return apiRequest<QuotationItemRequestRow[]>({
    path: `/quotations/${quotationId}/requests`,
  })
}

export async function createRequest(
  quotationId: number,
  input: QuotationItemRequestCreateInput,
): Promise<QuotationItemRequestRow> {
  return apiRequest<QuotationItemRequestRow>({
    path: `/quotations/${quotationId}/requests`,
    method: "POST",
    body: input,
  })
}

export async function updateRequest(
  quotationId: number,
  requestId: number,
  input: QuotationItemRequestUpdateInput,
  rowVersion: number,
): Promise<QuotationItemRequestRow> {
  return apiRequest<QuotationItemRequestRow>({
    path: `/quotations/${quotationId}/requests/${requestId}`,
    method: "PUT",
    body: input,
    headers: { "If-Match": String(rowVersion) },
  })
}

export async function deleteRequest(quotationId: number, requestId: number): Promise<void> {
  await apiRequest<void>({
    path: `/quotations/${quotationId}/requests/${requestId}`,
    method: "DELETE",
  })
}
