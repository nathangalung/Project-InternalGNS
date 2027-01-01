import { costMissing, storedCost } from "@/features/items/itemKinds"
import type { ProductRow } from "@/features/quotations/types"
import { ApiError } from "@/lib/api-client"
import type { QuotationItemRow } from "@/types/api"
import type { ProductItem } from "./wizard"

// Blocked here to name the card.
export const QTY_ERROR = "Jumlah harus lebih dari 0."

// Raw form value to quantity.
export function parseQty(raw: string | number | undefined): number {
  const n = Number(raw)
  return Number.isFinite(n) ? n : 0
}

export function isValidQty(qty: number): boolean {
  return Number.isFinite(qty) && qty > 0
}

// Lines whose qty fails.
export function countInvalidQty(lines: { qty: number }[], allow0 = false): number {
  return lines.filter((l) => qtyIssue(l.qty, allow0)).length
}

// Server refuses only negative qty.
export const PO_QTY_ERROR = "Jumlah harus berupa angka 0 atau lebih."

// Why a line's qty fails.
export function qtyIssue(qty: number, allow0: boolean): string | undefined {
  if (!allow0) return isValidQty(qty) ? undefined : QTY_ERROR
  return Number.isFinite(qty) && qty >= 0 ? undefined : PO_QTY_ERROR
}

// Keyed by the sent items index.
export function qtyErrorIndexes(err: unknown): Map<number, string> {
  const out = new Map<number, string>()
  if (!(err instanceof ApiError) || err.status !== 422) return out
  for (const [key, value] of Object.entries(err.body?.fields ?? {})) {
    const m = /^items\[(\d+)\]\.qty$/.exec(key)
    if (m) out.set(Number(m[1]), value)
  }
  return out
}

// Index errors to card ids.
export function qtyErrorsById(
  lines: { id: number }[],
  byIndex: Map<number, string>,
): Record<number, string> {
  const out: Record<number, string> = {}
  for (const [i, msg] of byIndex) {
    const line = lines[i]
    if (line) out[line.id] = msg
  }
  return out
}

type RequestLine = Pick<
  ProductItem,
  "itemId" | "impaCode" | "name" | "requestedImpa" | "requestedName"
>

// Free-text offers keep their code here.
export function requestedCode(p: RequestLine): string {
  return p.requestedImpa || (p.itemId === undefined ? p.impaCode : "")
}

// Nothing offered or no request code: no difference.
export function requestDiffers(p: RequestLine): boolean {
  if (!p.name) return false
  const impaCode = requestedCode(p)
  const name = p.requestedName || p.name
  return name !== p.name || (impaCode !== "" && impaCode !== p.impaCode)
}

// Mirrors the fn_change_quotation_status send rule.
export function lineGaps(p: ProductItem, pricing = true): string[] {
  if (p.noOffer) return []
  const gaps: string[] = []
  if (p.itemId === undefined) gaps.push("produk")
  if (p.vendorProductId === undefined && p.vendorId === undefined) gaps.push("vendor")
  if (costMissing(p.costPrice, p.kind)) gaps.push("harga beli")
  if (pricing && !(p.sellingPrice > 0)) gaps.push("harga jual")
  return gaps
}

// Ready to be sent.
export function isLineComplete(p: ProductItem, pricing = true): boolean {
  return lineGaps(p, pricing).length === 0
}

// Send refuses an unchecked line.
const UNCHECKED = "belum dicek"

// A line short of data
export type LineProblem = {
  id: number
  position: number
  name: string
  problems: string[]
}

// Any line still awaiting Sudah Dicek.
export function anyUnchecked(lines: LineProblem[]): boolean {
  return lines.some((l) => l.problems.includes(UNCHECKED))
}

// A wizard line's shown name.
function wizardName(p: ProductItem): string {
  return p.name || p.requestedName || "Tanpa nama"
}

// Lines not ready to send
export function linesToComplete(products: ProductItem[], pricing = true): LineProblem[] {
  return products.flatMap((p, i) => {
    const problems = lineGaps(p, pricing)
    // Unoffered lines need checking too.
    if (p.checked === false) problems.push(UNCHECKED)
    return problems.length > 0 ? [{ id: p.id, position: i + 1, name: wizardName(p), problems }] : []
  })
}

// Stored line, as send rule reads it.
export type StoredLine = Pick<
  QuotationItemRow,
  | "id"
  | "itemType"
  | "isAvailable"
  | "isChecked"
  | "offeredItemId"
  | "unitId"
  | "vendorProductId"
  | "costPrice"
  | "offeredKind"
  | "sellingPrice"
  | "requestedName"
  | "offeredName"
>

// Stored lines the send refuses
export function storedLineGaps(items: StoredLine[]): LineProblem[] {
  const out: LineProblem[] = []
  let position = 0
  for (const it of items) {
    if (it.itemType !== "product") continue
    position += 1
    const problems: string[] = []
    if (it.isAvailable) {
      if (it.offeredItemId === undefined) problems.push("produk")
      if (it.unitId === undefined) problems.push("satuan")
      if (it.vendorProductId === undefined) problems.push("vendor")
      if (storedCost(it.costPrice, it.offeredKind) === null) problems.push("harga beli")
      if (it.sellingPrice !== undefined && !(Number(it.sellingPrice) > 0)) {
        problems.push("harga jual")
      }
    }
    if (!it.isChecked) problems.push(UNCHECKED)
    if (problems.length > 0) {
      out.push({ id: it.id, position, name: it.offeredName || it.requestedName, problems })
    }
  }
  return out
}

// An offered line sold below cost.
export type BelowCost = {
  id: number
  position: number
  name: string
  sellingPrice: number
  costPrice: number
}

// Offered lines priced under harga beli.
export function belowCostLines(items: StoredLine[]): BelowCost[] {
  const out: BelowCost[] = []
  let position = 0
  for (const it of items) {
    if (it.itemType !== "product") continue
    position += 1
    // Hidden figures are left out.
    if (!it.isAvailable || it.sellingPrice === undefined || it.costPrice === undefined) continue
    const sellingPrice = Number(it.sellingPrice)
    const costPrice = Number(it.costPrice)
    // Unpriced lines are send gaps instead.
    if (sellingPrice > 0 && sellingPrice < costPrice) {
      out.push({
        id: it.id,
        position,
        name: it.offeredName || it.requestedName,
        sellingPrice,
        costPrice,
      })
    }
  }
  return out
}

// A line as text
export function describeLine(p: LineProblem): string {
  return `Produk ${p.position} (${p.name}): ${p.problems.join(", ")}`
}

// Mirrors requestDiffers in the wizard.
export function offerDiffers(p: ProductRow): boolean {
  if (!p.name) return false
  const impaCode = p.requestedImpa ?? ""
  const name = p.requestedName ?? ""
  return (impaCode !== "" && impaCode !== p.impaCode) || (name !== "" && name !== p.name)
}
