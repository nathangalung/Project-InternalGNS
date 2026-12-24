import { ApiError } from "@/lib/api-client"
import { isVersionConflict } from "@/lib/errors"
import { formErrors } from "@/lib/form-errors"
import { formatNumber, toNum } from "@/lib/format"
import { landedUnitCost, lineTotal, spreadShipping } from "@/lib/landed-cost"
import type { ListSort } from "@/lib/list-search"
import { moneyFromStored } from "@/lib/money-input"
import type {
  PurchaseInput,
  PurchaseLineInput,
  PurchaseNeedRow,
  PurchaseRow,
  PurchaseStatus,
} from "@/types/api"
import type { PurchaseParams } from "./api"
import type { PurchaseFilterValues, PurchaseSort } from "./list-search"

export const PURCHASE_STATUS_LABEL: Record<PurchaseStatus, string> = {
  ordered: "Dipesan",
  received: "Diterima",
  cancelled: "Dibatalkan",
}

export const PURCHASE_BADGE: Record<PurchaseStatus, { bg: string; color: string }> = {
  ordered: { bg: "#FEF3C7", color: "#92400E" },
  received: { bg: "#DCFCE7", color: "#166534" },
  cancelled: { bg: "#FEE2E2", color: "#991B1B" },
}

// List query from screen state.
export function purchaseParams(
  search: string,
  f: PurchaseFilterValues,
  sort: ListSort<PurchaseSort> | null,
  page?: { limit: number; offset: number },
): PurchaseParams {
  return {
    q: search || undefined,
    status: f.statuses.join(",") || undefined,
    vendorId: f.vendorId ?? undefined,
    dateFrom: f.dateFrom || undefined,
    dateTo: f.dateTo || undefined,
    sortBy: sort?.key,
    sortDir: sort?.dir,
    ...page,
  }
}

// Comma or dot, two decimals.
export function qtyTyped(raw: string): string {
  const [whole, ...rest] = raw
    .replace(/\./g, ",")
    .replace(/[^\d,]/g, "")
    .split(",")
  const digits = whole.replace(/^0+(?=\d)/, "")
  if (rest.length === 0) return digits
  return `${digits || "0"}.${rest.join("").slice(0, 2)}`
}

export function qtyShown(value: string): string {
  return value.replace(".", ",")
}

// "10.000" -> "10".
export function qtyFromStored(stored: string | undefined): string {
  if (stored === undefined) return ""
  return String(Number(stored))
}

// One nota line.
export type LineForm = {
  key: string
  itemId: number | null
  itemName: string
  itemCode?: string
  unitId: number | null
  qty: string
  unitPrice: string
  // Null goes to stock
  poItemId: number | null
  // Kept link, may be filled
  poLabel?: string
}

export type PurchaseForm = {
  vendorId: number | null
  vendorName: string
  purchaseDate: string
  receiptNo: string
  shippingCost: string
  notes: string
  lines: LineForm[]
}

export function emptyLine(key: string): LineForm {
  return {
    key,
    itemId: null,
    itemName: "",
    unitId: null,
    qty: "",
    unitPrice: "",
    poItemId: null,
  }
}

export function emptyPurchaseForm(today: string): PurchaseForm {
  return {
    vendorId: null,
    vendorName: "",
    purchaseDate: today,
    receiptNo: "",
    shippingCost: "0",
    notes: "",
    lines: [emptyLine("baris-1")],
  }
}

// Client PO by number.
export function poLabel(poNumber: string | undefined): string {
  return poNumber ? `PO ${poNumber}` : "Belum ada No. PO"
}

// Untuk option text.
export function needLabel(n: PurchaseNeedRow): string {
  const base = `${poLabel(n.poNumber)}, ${n.clientName}, sisa ${formatNumber(n.needQty)} ${n.unitCode}`
  return toNum(n.orderedQty) > 0
    ? `${base}, dipesan ${formatNumber(n.orderedQty)} ${n.unitCode}`
    : base
}

// Under a need's qty.
export function needParts(n: PurchaseNeedRow): string {
  return [
    `dari ${formatNumber(n.qty)}`,
    toNum(n.coveredQty) > 0 && `sudah ada ${formatNumber(n.coveredQty)}`,
    toNum(n.orderedQty) > 0 && `dipesan ${formatNumber(n.orderedQty)}`,
  ]
    .filter(Boolean)
    .join(", ")
}

// PO lines, unordered ones first.
export function formFromNeeds(open: PurchaseNeedRow[], today: string): PurchaseForm {
  if (open.length === 0) return emptyPurchaseForm(today)
  const due = open.filter((n) => toNum(n.needQty) > 0)
  const needs = due.length > 0 ? due : open
  const vendor = needs.find((n) => n.vendorId !== undefined)
  return {
    ...emptyPurchaseForm(today),
    vendorId: vendor?.vendorId ?? null,
    vendorName: vendor?.vendorName ?? "",
    lines: needs.map((n) => ({
      key: `need-${n.poItemId}`,
      itemId: n.itemId,
      itemName: n.itemName,
      itemCode: n.itemCode,
      unitId: n.unitId,
      // Already ordered, the user decides
      qty: toNum(n.needQty) > 0 ? qtyFromStored(n.needQty) : "",
      // Another vendor's price misleads
      unitPrice: n.vendorId === vendor?.vendorId ? moneyFromStored(n.unitCost) : "",
      poItemId: n.poItemId,
      poLabel: `${poLabel(n.poNumber)}, ${n.clientName}`,
    })),
  }
}

export function formFromPurchase(p: PurchaseRow): PurchaseForm {
  return {
    vendorId: p.vendorId,
    vendorName: p.vendorName,
    purchaseDate: p.purchaseDate,
    receiptNo: p.receiptNo ?? "",
    shippingCost: moneyFromStored(p.shippingCost),
    notes: p.notes ?? "",
    lines: (p.lines ?? []).map((l) => ({
      key: `line-${l.id}`,
      itemId: l.itemId,
      itemName: l.itemName,
      itemCode: l.itemCode,
      unitId: l.unitId,
      qty: qtyFromStored(l.qty),
      unitPrice: moneyFromStored(l.unitPrice),
      poItemId: l.poItemId ?? null,
      poLabel: l.poItemId
        ? [poLabel(l.poNumber), l.clientName].filter(Boolean).join(", ")
        : undefined,
    })),
  }
}

export function purchaseInput(form: PurchaseForm, receive: boolean): PurchaseInput {
  const receiptNo = form.receiptNo.trim()
  const notes = form.notes.trim()
  return {
    vendorId: form.vendorId as number,
    purchaseDate: form.purchaseDate,
    ...(receiptNo ? { receiptNo } : {}),
    shippingCost: form.shippingCost.trim() || "0",
    ...(notes ? { notes } : {}),
    lines: form.lines.map((l) => {
      const line: PurchaseLineInput = {
        itemId: l.itemId as number,
        unitId: l.unitId as number,
        qty: l.qty,
        unitPrice: l.unitPrice,
      }
      if (l.poItemId !== null) line.poItemId = l.poItemId
      return line
    }),
    ...(receive ? { receive } : {}),
  }
}

type TopField = "vendorId" | "purchaseDate" | "receiptNo" | "shippingCost" | "notes" | "lines"
export type LineField = "item" | "unit" | "qty" | "unitPrice" | "target"

export type PurchaseErrors = {
  fields: Partial<Record<TopField, string>>
  lines: Record<number, Partial<Record<LineField, string>>>
}

const MONEY = /^\d+(\.\d{1,2})?$/

function money(v: string): boolean {
  return MONEY.test(v.trim())
}

// Mirrors the API's checks.
export function purchaseErrors(form: PurchaseForm): PurchaseErrors {
  const fields: PurchaseErrors["fields"] = {}
  const lines: PurchaseErrors["lines"] = {}
  if (form.vendorId === null) fields.vendorId = "Pilih vendor."
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.purchaseDate)) {
    fields.purchaseDate = "Tanggal pembelian wajib diisi."
  }
  if (form.shippingCost.trim() !== "" && !money(form.shippingCost)) {
    fields.shippingCost = "Ongkir harus berupa angka 0 atau lebih."
  } else if (form.lines.length > 0 && preview(form).goodsZero) {
    fields.shippingCost = "Ongkir tidak dapat dibagi karena nilai barang 0."
  }
  if (form.lines.length === 0) fields.lines = "Tambahkan minimal satu baris."
  form.lines.forEach((l, i) => {
    const e: Partial<Record<LineField, string>> = {}
    if (l.itemId === null) e.item = "Pilih produk."
    if (l.unitId === null) e.unit = "Pilih satuan."
    if (!(Number(l.qty) > 0)) e.qty = "Jumlah harus lebih dari 0."
    if (!money(l.unitPrice)) e.unitPrice = "Harga satuan harus berupa angka 0 atau lebih."
    if (Object.keys(e).length > 0) lines[i] = e
  })
  return { fields, lines }
}

export function hasErrors(e: PurchaseErrors): boolean {
  return (
    Object.keys(e.fields).length > 0 ||
    Object.values(e.lines).some((l) => Object.keys(l).length > 0)
  )
}

const TOP: readonly TopField[] = [
  "vendorId",
  "purchaseDate",
  "receiptNo",
  "shippingCost",
  "notes",
  "lines",
]

const LINE_KEY = /^lines\[(\d+)\]\.(itemId|unitId|qty|unitPrice|poItemId)$/

const SERVER_FIELD: Record<string, LineField> = {
  itemId: "item",
  unitId: "unit",
  qty: "qty",
  unitPrice: "unitPrice",
  poItemId: "target",
}

export const STALE_PURCHASE =
  "Pembelian ini baru saja diubah orang lain. Muat ulang halaman lalu ulangi."

// 422 fields on their inputs.
export function serverErrors(err: unknown): PurchaseErrors & { banner: string | null } {
  if (isVersionConflict(err)) return { fields: {}, lines: {}, banner: STALE_PURCHASE }
  const sent = err instanceof ApiError ? Object.keys(err.body?.fields ?? {}) : []
  const lineKeys = sent.filter((k) => LINE_KEY.test(k))
  const split = formErrors<string>(err, [...TOP, ...lineKeys], "Gagal menyimpan pembelian.")
  const out: PurchaseErrors & { banner: string | null } = {
    fields: {},
    lines: {},
    banner: split.banner,
  }
  for (const [key, msg] of Object.entries(split.fields)) {
    const m = LINE_KEY.exec(key)
    if (!m) {
      out.fields[key as TopField] = msg
      continue
    }
    const i = Number(m[1])
    out.lines[i] = { ...out.lines[i], [SERVER_FIELD[m[2]]]: msg }
  }
  return out
}

export type CostPreview = {
  lines: { lineTotal: string; share: string; landed: string }[]
  goods: string
  total: string
  goodsZero: boolean
}

// Bagian Ongkir and Harga Modal.
export function preview(form: PurchaseForm): CostPreview {
  const totals = form.lines.map((l) => lineTotal(l.qty, l.unitPrice))
  const shares = spreadShipping(form.shippingCost, totals)
  const goods = totals.reduce((a, t) => a + Math.round(Number(t) * 100), 0)
  const shipping = Math.round(toNum(form.shippingCost) * 100)
  return {
    lines: form.lines.map((l, i) => {
      const share = shares?.[i] ?? "0.00"
      return { lineTotal: totals[i], share, landed: landedUnitCost(totals[i], share, l.qty) }
    }),
    goods: (goods / 100).toFixed(2),
    total: ((goods + shipping) / 100).toFixed(2),
    goodsZero: shares === null,
  }
}

// Same product and unit needs.
export function untukOptions(
  line: LineForm,
  needs: PurchaseNeedRow[],
): { value: number; label: string }[] {
  const out: { value: number; label: string }[] = []
  if (line.poItemId !== null && line.poLabel) {
    out.push({ value: line.poItemId, label: line.poLabel })
  }
  for (const n of needs) {
    if (n.itemId !== line.itemId || n.unitId !== line.unitId) continue
    if (out.some((o) => o.value === n.poItemId)) continue
    out.push({ value: n.poItemId, label: needLabel(n) })
  }
  return out
}

// Pindahkan ke Stok qty check.
export function moveError(qty: string, allocated: string): string | null {
  const n = Number(qty)
  if (!(n > 0)) return "Jumlah harus lebih dari 0."
  const max = Number(allocated)
  if (n > max) return `Paling banyak ${formatNumber(max)} sesuai bagian PO.`
  return null
}
