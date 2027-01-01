import { API_BASE } from "@/lib/api-base"
import { getAccessToken, isExpired, refreshSession, renewSession, sameOwner } from "@/lib/session"
import type { ProblemDetail } from "@/types/api"

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: ProblemDetail | null,
    message: string,
  ) {
    super(message)
    this.name = "ApiError"
  }
}

type RequestInput = {
  path: string
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  body?: unknown
  signal?: AbortSignal
  headers?: Record<string, string>
  // Credential calls: a 401 is an answer.
  authed?: boolean
  // Outlives the page, for pagehide sends.
  keepalive?: boolean
  // No data at risk offline.
  savesNothing?: boolean
}

type FetchInit = RequestInit & { authed?: boolean }

// Credentialed so revocation can expire cookie.
function send(path: string, init: FetchInit, token: string | null): Promise<Response> {
  const headers = new Headers(init.headers)
  if (token) headers.set("authorization", `Bearer ${token}`)
  return fetch(`${API_BASE}${path}`, { ...init, headers, credentials: "include" })
}

function sessionOver(): ApiError {
  return new ApiError(401, null, "Sesi berakhir, silakan masuk kembali.")
}

// Refreshes once on 401, then replays once.
// An ended session waits for its login.
async function fetchAuthed(path: string, init: FetchInit): Promise<Response> {
  const waited = init.authed !== false && isExpired()
  const sent = init.authed === false ? null : waited ? await renewSession(null) : getAccessToken()
  if (waited && sent === null) throw sessionOver()
  const res = await send(path, init, sent)
  if (res.status !== 401 || init.authed === false) return res
  // Drain body so connection is reused.
  void res.body?.cancel()
  const token = (await refreshSession(sent)) ?? (await renewSession(sent))
  // Never replay under another user's login.
  if (!token || (sent !== null && !sameOwner(sent, token))) throw sessionOver()
  return send(path, init, token)
}

async function doFetch({
  path,
  method = "GET",
  body,
  signal,
  headers,
  authed,
  keepalive,
}: RequestInput): Promise<Response> {
  return fetchAuthed(path, {
    method,
    signal,
    authed,
    keepalive,
    headers: { "content-type": "application/json", ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

async function parseResponse(res: Response): Promise<unknown> {
  if (res.status === 204) return null
  const text = await res.text()
  return text ? JSON.parse(text) : null
}

// Non RFC 7807 bodies become null.
export function parseProblem(text: string): ProblemDetail | null {
  if (!text) return null
  try {
    const parsed: unknown = JSON.parse(text)
    return isProblem(parsed) ? parsed : null
  } catch {
    return null
  }
}

function optionalString(v: unknown): boolean {
  return v === undefined || typeof v === "string"
}

// RFC 7807 shape check.
function isProblem(v: unknown): v is ProblemDetail {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false
  const p = v as Record<string, unknown>
  if (typeof p.status !== "number" || typeof p.title !== "string") return false
  if (![p.type, p.detail, p.instance, p.code].every(optionalString)) return false
  if (p.fields === undefined) return true
  return (
    !!p.fields &&
    typeof p.fields === "object" &&
    Object.values(p.fields).every((f) => typeof f === "string")
  )
}

// Error from a failed response.
async function failure(res: Response): Promise<ApiError> {
  const problem = parseProblem(await res.text().catch(() => ""))
  const fallback = `Permintaan gagal (${res.status}).`
  return new ApiError(res.status, problem, extractErrorMessage(problem, fallback))
}

// Writes on their way, by content.
const writing = new Map<string, Promise<unknown>>()

const MAYBE_SAVED =
  "Koneksi terputus. Data ini mungkin sudah tersimpan. Cek dulu sebelum menyimpan lagi."

// A double click writes once.
export function apiRequest<T>(input: RequestInput): Promise<T> {
  if ((input.method ?? "GET") === "GET") return requestOnce<T>(input)
  const key = JSON.stringify([input.method, input.path, input.body, input.headers])
  const pending = writing.get(key) as Promise<T> | undefined
  if (pending) return pending
  const sent = requestOnce<T>(input)
    .catch((err: unknown) => {
      // May be committed already.
      if (err instanceof TypeError && input.authed !== false && !input.savesNothing) {
        throw new Error(MAYBE_SAVED)
      }
      throw err
    })
    .finally(() => writing.delete(key))
  writing.set(key, sent)
  return sent
}

async function requestOnce<T>(input: RequestInput): Promise<T> {
  const res = await doFetch(input)
  if (!res.ok) throw await failure(res)
  if (res.status === 204) return undefined as T
  return (await parseResponse(res)) as T
}

// Authed event stream.
export async function openStream(path: string, signal: AbortSignal): Promise<Response> {
  const res = await fetchAuthed(path, { signal, headers: { accept: "text/event-stream" } })
  if (!res.ok) throw await failure(res)
  return res
}

// No content type, browser sets boundary.
export async function postForm<T>(path: string, form: FormData): Promise<T> {
  const res = await fetchAuthed(path, { method: "POST", body: form })
  if (!res.ok) throw await failure(res)
  return (await parseResponse(res)) as T
}

// Null on 404, else rethrow.
export async function nullOn404<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null
    throw err
  }
}

export type PaginatedList<T> = { rows: T[]; total: number }

type QueryValue = string | number | boolean | undefined | null | (string | number)[]

// Skips empty values, arrays become CSV.
export function buildQuery(params: Record<string, QueryValue>): string {
  const search = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue
    if (Array.isArray(v)) {
      if (v.length > 0) search.set(k, v.join(","))
      continue
    }
    if (typeof v === "string") {
      if (v) search.set(k, v)
      continue
    }
    search.set(k, String(v))
  }
  return search.toString()
}

// Total from X-Total-Count, else rows.length.
export async function apiList<T>(input: RequestInput): Promise<PaginatedList<T>> {
  const res = await doFetch(input)
  if (!res.ok) throw await failure(res)
  const parsed = await parseResponse(res)
  const rows = (parsed ?? []) as T[]
  const header = res.headers.get("X-Total-Count")
  const total = header ? Number.parseInt(header, 10) : rows.length
  return { rows, total: Number.isFinite(total) ? total : rows.length }
}

// Shows detail, else field values only.
export function extractErrorMessage(problem: ProblemDetail | null, fallback: string): string {
  if (!problem) return fallback
  if (problem.detail) return problem.detail
  return joinFieldMessages(problem.fields) || problem.title || fallback
}

// Joins field messages like httperr does.
export function joinFieldMessages(fields: Record<string, string> | undefined): string {
  const parts = [
    ...new Set(
      Object.values(fields ?? {})
        .map((v) => v.trim())
        .filter((v) => v.length > 0),
    ),
  ]
  if (parts.length <= 1) return parts[0] ?? ""
  return parts.map((p) => (/[.!?]$/.test(p) ? p : `${p}.`)).join(" ")
}

export type TransferKind = "upload" | "download"

const TRANSFER_FALLBACK: Record<TransferKind, string> = {
  upload: "Gagal mengunggah berkas.",
  download: "Gagal mengunduh berkas.",
}

// Proxy details are English, so mapped.
export function transferFailureMessage(
  kind: TransferKind,
  status: number,
  problem: ProblemDetail | null,
): string {
  const fallback = TRANSFER_FALLBACK[kind]
  if (kind === "upload") {
    if (status === 409) return "Berkas dengan nama yang sama baru saja diunggah. Coba lagi."
    if (status === 400) return "Jenis berkas tidak diizinkan."
    return fallback
  }
  if (status === 409 || status === 422) return extractErrorMessage(problem, fallback)
  return fallback
}

// Error from a failed transfer.
async function transferFailure(res: Response, kind: TransferKind): Promise<ApiError> {
  const problem = parseProblem(await res.text().catch(() => ""))
  return new ApiError(res.status, problem, transferFailureMessage(kind, res.status, problem))
}

type PickerType = { description: string; accept: Record<string, string[]> }

const PICKER_PDF: PickerType = { description: "PDF", accept: { "application/pdf": [".pdf"] } }
const PICKER_XML: PickerType = { description: "XML", accept: { "application/xml": [".xml"] } }
const PICKER_XLSX: PickerType = {
  description: "Excel",
  accept: {
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
  },
}
const PICKER_ANY: PickerType = { description: "Berkas", accept: { "*/*": [] } }

// Save dialog filter by extension.
function pickerForFilename(filename: string): PickerType {
  const ext = filename.split(".").pop()?.toLowerCase()
  if (ext === "pdf") return PICKER_PDF
  if (ext === "xlsx") return PICKER_XLSX
  if (ext === "xml") return PICKER_XML
  return PICKER_ANY
}

// Dialog first, before the gesture lapses.
async function downloadBinary(
  path: string,
  filename: string,
  pickerType: PickerType,
): Promise<void> {
  const target = await chooseTarget(filename, pickerType)
  if (target.kind === "cancelled") return
  let blob: Blob
  try {
    const res = await fetchAuthed(path, { method: "GET" })
    if (!res.ok) throw await transferFailure(res, "download")
    blob = await res.blob()
  } catch (err) {
    await discardTarget(target)
    throw err
  }
  await writeTarget(target, blob, filename)
}

export const downloadPdf = (path: string, filename: string) =>
  downloadBinary(path, filename, PICKER_PDF)
export const downloadXml = (path: string, filename: string) =>
  downloadBinary(path, filename, PICKER_XML)
export const downloadXlsx = (path: string, filename: string) =>
  downloadBinary(path, filename, PICKER_XLSX)

// Authed download, picker by extension.
export const downloadFile = (path: string, filename: string) =>
  downloadBinary(path, filename, pickerForFilename(filename))

// Authed asset upload via API proxy.
export async function uploadAsset(path: string, file: File): Promise<void> {
  const res = await fetchAuthed(path, {
    method: "PUT",
    body: file,
    headers: { "Content-Type": file.type || "application/octet-stream" },
  })
  if (!res.ok) throw await transferFailure(res, "upload")
}

// Asset as blob URL, caller revokes.
export async function fetchObjectUrl(path: string): Promise<string> {
  const res = await fetchAuthed(path, { method: "GET" })
  if (!res.ok) throw await transferFailure(res, "download")
  const blob = await res.blob()
  return URL.createObjectURL(blob)
}

// Picked file, link download, or cancelled.
type SaveTarget =
  { kind: "picked"; handle: FileSystemFileHandle } | { kind: "link" } | { kind: "cancelled" }

type SavePicker = (opts: {
  suggestedName: string
  types?: PickerType[]
}) => Promise<FileSystemFileHandle>

// Picker where supported, else link download.
async function chooseTarget(filename: string, pickerType: PickerType): Promise<SaveTarget> {
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker
  if (typeof picker !== "function") return { kind: "link" }
  try {
    const handle = await picker.call(window, { suggestedName: filename, types: [pickerType] })
    return { kind: "picked", handle }
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return { kind: "cancelled" }
    return { kind: "link" }
  }
}

// Remove a picked, unwritten file.
async function discardTarget(target: SaveTarget): Promise<void> {
  if (target.kind !== "picked") return
  const handle = target.handle as FileSystemFileHandle & { remove?: () => Promise<void> }
  try {
    await handle.remove?.()
  } catch {
    // Empty file stays, failure is reported.
  }
}

// Outlives folder browsing in save dialog.
export const LINK_BLOB_TTL_MS = 10 * 60 * 1000

// Unwritable picked file falls back to link.
async function writeTarget(target: SaveTarget, blob: Blob, filename: string): Promise<void> {
  if (target.kind === "cancelled") return
  if (target.kind === "picked") {
    try {
      const writable = await target.handle.createWritable()
      await writable.write(blob)
      await writable.close()
      return
    } catch {
      // Fall through to the link.
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), LINK_BLOB_TTL_MS)
}
