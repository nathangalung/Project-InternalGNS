import { ApiError } from "@/lib/api-client"
import { isVersionConflict } from "@/lib/errors"
import { formErrors } from "@/lib/form-errors"
import { toNum } from "@/lib/format"
import { landedUnitCost, lineTotal, spreadShipping } from "@/lib/landed-cost"
import { moneyFromStored, moneyShown, moneyTyped } from "@/lib/money-input"
import type { PurchaseInput, PurchaseLineInput, PurchaseNeedRow, PurchaseRow } from "@/types/api"
import { needLabel, poLine } from "./purchaseNeeds"
import { isOpenPurchase } from "./purchaseStatus"

// Quantities read like rupiah.
export const qtyTyped = moneyTyped
export const qtyShown = moneyShown

// "10.000" -> "10".
export function qtyFromStored(stored: string | undefined): string {
  if (stored === undefined) return ""
  return String(Number(stored))
}

// A nota line.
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
  // PO dropped by a changed product
  link?: PoLink
  // Why the price is blank
  priceHint?: string
}

type PoLink = { itemId: number; unitId: number; poItemId: number; poLabel?: string }

type LinkPatch = Pick<LineForm, "itemId" | "unitId" | "poItemId" | "poLabel" | "link">

// Same product and unit keep PO.
function relink(line: LineForm, itemId: number | null, unitId: number | null): LinkPatch {
  const link =
    line.itemId !== null && line.unitId !== null && line.poItemId !== null
      ? {
          itemId: line.itemId,
          unitId: line.unitId,
          poItemId: line.poItemId,
          poLabel: line.poLabel,
        }
      : line.link
  if (link && link.itemId === itemId && link.unitId === unitId) {
    return { itemId, unitId, poItemId: link.poItemId, poLabel: link.poLabel, link: undefined }
  }
  return { itemId, unitId, poItemId: null, poLabel: undefined, link }
}

type ItemPick = { id: number; name: string; code?: string; defaultUnitId?: number }

export function relinkItem(line: LineForm, item: ItemPick | null): Partial<LineForm> {
  const poUnit = line.poItemId === null ? line.link?.unitId : line.unitId
  const back = item !== null && item.id === (line.link?.itemId ?? line.itemId)
  const unitId = back ? (poUnit ?? line.unitId) : (item?.defaultUnitId ?? line.unitId)
  return {
    ...relink(line, item?.id ?? null, unitId),
    itemName: item?.name ?? "",
    itemCode: item?.code,
  }
}

export function relinkUnit(line: LineForm, unitId: number | null): LinkPatch {
  return relink(line, line.itemId, unitId)
}

export type PurchaseFormValues = {
  vendorId: number | null
  vendorName: string
  purchaseDate: string
  // Perkiraan Tiba, may be blank
  expectedDate: string
  receiptNo: string
  shippingCost: string
  // Beside the prices, never in cost
  ppnAmount: string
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

export function emptyPurchaseForm(today: string): PurchaseFormValues {
  return {
    vendorId: null,
    vendorName: "",
    purchaseDate: today,
    expectedDate: "",
    receiptNo: "",
    shippingCost: "0",
    ppnAmount: "",
    notes: "",
    lines: [emptyLine("added-0")],
  }
}

// PO lines, unordered lines first.
export function formFromNeeds(open: PurchaseNeedRow[], today: string): PurchaseFormValues {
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
      // Already ordered says how much.
      poLabel: toNum(n.needQty) > 0 ? poLine(n.poNumber, n.lineNumber, n.clientName) : needLabel(n),
      priceHint:
        n.vendorId !== vendor?.vendorId && n.vendorName
          ? `Vendor terakhirnya ${n.vendorName}. Isi harga vendor ini.`
          : undefined,
    })),
  }
}

// Beli Ulang, what is still missing.
export function reorderForm(
  p: PurchaseRow,
  needs: PurchaseNeedRow[],
  today: string,
): PurchaseFormValues {
  const lines = formFromPurchase(p).lines.flatMap((l) => {
    if (l.poItemId === null) return [l]
    const need = needs.find((n) => n.poItemId === l.poItemId)
    const bought = Number(p.lines?.find((x) => x.poItemId === l.poItemId)?.poQty ?? l.qty)
    // A late nota is still ordered.
    const elsewhere = Number(need?.orderedQty ?? 0) - (isOpenPurchase(p.status) ? bought : 0)
    const left = need ? Number(need.qty) - Number(need.coveredQty) - elsewhere : 0
    if (left <= 0) return []
    return [{ ...l, qty: left < bought ? String(left) : l.qty }]
  })
  return {
    ...emptyPurchaseForm(today),
    vendorId: p.vendorId,
    vendorName: p.vendorName,
    ...(lines.length > 0 ? { lines } : {}),
  }
}

// Fine while ordered, refused on Diterima.
export const PRICE_MISSING = "Harga belum diisi"

export function formFromPurchase(p: PurchaseRow): PurchaseFormValues {
  return {
    vendorId: p.vendorId,
    vendorName: p.vendorName,
    purchaseDate: p.purchaseDate,
    expectedDate: p.expectedDate ?? "",
    receiptNo: p.receiptNo ?? "",
    shippingCost: moneyFromStored(p.shippingCost),
    ppnAmount: toNum(p.ppnAmount) > 0 ? moneyFromStored(p.ppnAmount) : "",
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
      poLabel: l.poItemId ? poLine(l.poNumber, l.poLineNumber, l.clientName) : undefined,
    })),
  }
}

export function purchaseInput(form: PurchaseFormValues): PurchaseInput {
  const receiptNo = form.receiptNo.trim()
  const notes = form.notes.trim()
  return {
    vendorId: form.vendorId as number,
    purchaseDate: form.purchaseDate,
    ...(form.expectedDate ? { expectedDate: form.expectedDate } : {}),
    ...(receiptNo ? { receiptNo } : {}),
    shippingCost: form.shippingCost.trim() || "0",
    ppnAmount: form.ppnAmount.trim() || "0",
    ...(notes ? { notes } : {}),
    lines: form.lines.map((l) => {
      const line: PurchaseLineInput = {
        itemId: l.itemId as number,
        unitId: l.unitId as number,
        qty: l.qty,
        unitPrice: l.unitPrice.trim() || "0",
      }
      if (l.poItemId !== null) line.poItemId = l.poItemId
      return line
    }),
  }
}

type HeaderField =
  | "vendorId"
  | "purchaseDate"
  | "expectedDate"
  | "receiptNo"
  | "shippingCost"
  | "ppnAmount"
  | "notes"
  | "lines"
export type LineField = "item" | "unit" | "qty" | "unitPrice" | "target"

export type PurchaseErrors = {
  fields: Partial<Record<HeaderField, string>>
  lines: Record<number, Partial<Record<LineField, string>>>
}

const MONEY_PATTERN = /^\d+(\.\d{1,2})?$/

function money(v: string): boolean {
  return MONEY_PATTERN.test(v.trim())
}

export const EXPECTED_BEFORE = "Perkiraan tiba tidak boleh sebelum tanggal pembelian."

// Mirrors the API's checks.
export function purchaseErrors(form: PurchaseFormValues): PurchaseErrors {
  const fields: PurchaseErrors["fields"] = {}
  const lines: PurchaseErrors["lines"] = {}
  if (form.vendorId === null) fields.vendorId = "Pilih vendor dari daftar."
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.purchaseDate)) {
    fields.purchaseDate = "Tanggal pembelian wajib diisi."
  } else if (form.purchaseDate < "2000") {
    fields.purchaseDate = "Tanggal pembelian terlalu lama. Cek tahunnya."
  }
  if (form.expectedDate !== "" && form.expectedDate < form.purchaseDate) {
    fields.expectedDate = EXPECTED_BEFORE
  }
  if (form.shippingCost.trim() !== "" && !money(form.shippingCost)) {
    fields.shippingCost = "Ongkir harus berupa angka 0 atau lebih."
  } else if (form.lines.length > 0 && costPreview(form).noGoodsValue) {
    fields.shippingCost = "Ongkir tidak dapat dibagi karena nilai barang 0."
  }
  if (form.lines.length === 0) fields.lines = "Tambahkan minimal 1 baris."
  form.lines.forEach((l, i) => {
    const e: Partial<Record<LineField, string>> = {}
    if (l.itemId === null) e.item = "Pilih produk dari daftar."
    if (l.unitId === null) e.unit = "Pilih satuan dari daftar."
    if (!(Number(l.qty) > 0)) e.qty = "Jumlah harus lebih dari 0."
    if (l.unitPrice.trim() && !money(l.unitPrice))
      e.unitPrice = "Harga satuan harus berupa angka 0 atau lebih."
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

const HEADER_FIELDS: readonly HeaderField[] = [
  "vendorId",
  "purchaseDate",
  "expectedDate",
  "receiptNo",
  "shippingCost",
  "ppnAmount",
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

const STALE_PURCHASE =
  "Pembelian ini sudah berubah sejak halaman ini dibuka, mungkin dari simpanan Anda tadi atau oleh pengguna lain. Buka notanya di tab lain untuk mencocokkan, lalu muat ulang halaman ini."
// Shown once fresh data is in
export const REFRESHED_PURCHASE =
  "Pembelian ini baru saja berubah. Datanya sudah diperbarui, periksa lalu ulangi."

// Fields of a 422 on inputs.
export function serverErrors(err: unknown): PurchaseErrors & { banner: string | null } {
  if (isVersionConflict(err)) return { fields: {}, lines: {}, banner: STALE_PURCHASE }
  const sent = err instanceof ApiError ? Object.keys(err.body?.fields ?? {}) : []
  const lineKeys = sent.filter((k) => LINE_KEY.test(k))
  const split = formErrors<string>(
    err,
    [...HEADER_FIELDS, ...lineKeys],
    "Gagal menyimpan pembelian.",
  )
  const out: PurchaseErrors & { banner: string | null } = {
    fields: {},
    lines: {},
    banner: split.banner,
  }
  for (const [key, msg] of Object.entries(split.fields)) {
    const m = LINE_KEY.exec(key)
    if (!m) {
      out.fields[key as HeaderField] = msg
      continue
    }
    const i = Number(m[1])
    out.lines[i] = { ...out.lines[i], [SERVER_FIELD[m[2]]]: msg }
  }
  return out
}

export type CostPreview = {
  lines: { lineTotal: string; landed: string }[]
  goods: string
  total: string
  noGoodsValue: boolean
}

// Line totals and Harga Modal.
export function costPreview(form: PurchaseFormValues): CostPreview {
  const totals = form.lines.map((l) => lineTotal(l.qty, l.unitPrice))
  const shares = spreadShipping(form.shippingCost, totals)
  const goods = totals.reduce((a, t) => a + Math.round(Number(t) * 100), 0)
  const shipping = Math.round(toNum(form.shippingCost) * 100)
  return {
    lines: form.lines.map((l, i) => {
      const share = shares?.[i] ?? "0.00"
      return { lineTotal: totals[i], landed: landedUnitCost(totals[i], share, l.qty) }
    }),
    goods: (goods / 100).toFixed(2),
    total: ((goods + shipping + Math.round(toNum(form.ppnAmount) * 100)) / 100).toFixed(2),
    noGoodsValue: shares === null,
  }
}
