import { ApiError } from "@/lib/api-client"
import { isVersionConflict } from "@/lib/errors"
import { formErrors } from "@/lib/form-errors"
import { formatNumber, poName, toNum } from "@/lib/format"
import { landedUnitCost, lineTotal, spreadShipping } from "@/lib/landed-cost"
import type { ListSort } from "@/lib/list-search"
import { moneyFromStored, moneyShown, moneyTyped } from "@/lib/money-input"
import type {
  PoMonitorRow,
  PoRowStatus,
  PurchaseInput,
  PurchaseLineInput,
  PurchaseNeedRow,
  PurchaseRow,
  PurchaseStatus,
} from "@/types/api"
import type { OrderParams, PurchaseParams } from "./api"
import {
  type OrderView,
  PO_ROW_STATUSES,
  type PurchaseFilterValues,
  type PurchaseSort,
  type PurchaseView,
} from "./list-search"

export const PURCHASE_STATUS_LABEL: Record<PurchaseView, string> = {
  ordered: "Dipesan",
  shipped: "Dikirim",
  late: "Terlambat",
  received: "Diterima",
  cancelled: "Dibatalkan",
}

export const ORDER_LABEL: Record<OrderView, string> = {
  need: "Perlu Dibeli",
  waiting: "Menunggu Barang",
  late: "Ada yang Terlambat",
  done: "Lengkap",
}

type Badge = { bg: string; color: string }

export const PURCHASE_BADGE: Record<PurchaseView, Badge> = {
  ordered: { bg: "#FEF3C7", color: "#92400E" },
  shipped: { bg: "#DBEAFE", color: "#1E40AF" },
  late: { bg: "#FFEDD5", color: "#9A3412" },
  received: { bg: "#DCFCE7", color: "#166534" },
  cancelled: { bg: "#FEE2E2", color: "#991B1B" },
}

// One barang on a PO.
export const ROW_BADGE: Record<PoRowStatus, Badge> = {
  ...PURCHASE_BADGE,
  open: { bg: "#E5E7EB", color: "#374151" },
  stock: { bg: "#EDE9FE", color: "#5B21B6" },
}

export const ORDER_BADGE: Record<OrderView, Badge> = {
  need: PURCHASE_BADGE.ordered,
  waiting: PURCHASE_BADGE.shipped,
  late: PURCHASE_BADGE.late,
  done: PURCHASE_BADGE.received,
}

type NotaState = Pick<PurchaseRow, "status" | "late">

export function purchaseView(p: NotaState): PurchaseView {
  return p.late ? "late" : p.status
}

// Late or cancelled, so buy again.
export function canBuyAgain(p: NotaState): boolean {
  return p.late || p.status === "cancelled"
}

export const NOTA_FIRST = "Unggah berkas nota dulu sebelum barang diterima."

// Cancelled notas need none.
export function missingNota(p: Pick<PurchaseRow, "status" | "receiptObjectKey">): boolean {
  return p.status !== "cancelled" && !p.receiptObjectKey
}

// Editable until it arrives.
export function isOpenPurchase(status: PurchaseStatus): boolean {
  return status === "ordered" || status === "shipped"
}

export function orderParams(
  search: string,
  view: OrderView | null,
  page: { limit: number; offset: number },
): OrderParams {
  return {
    q: search || undefined,
    ...(view === "late" ? { late: 1 as const } : { state: view ?? undefined }),
    ...page,
  }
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
    noReceipt: f.noFile ? 1 : undefined,
    sortBy: sort?.key,
    sortDir: sort?.dir,
    ...page,
  }
}

// Quantities read like rupiah.
export const qtyTyped = moneyTyped
export const qtyShown = moneyShown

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

// One PO's rows, searched.
export function searchPoRows(rows: PoMonitorRow[], q: string): PoMonitorRow[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  return rows.filter((r) => {
    const text = [r.itemCode, r.itemName, r.vendorName, r.purchaseNo, r.internalNote]
      .join(" ")
      .toLowerCase()
    return words.every((w) => text.includes(w))
  })
}

// Statuses present, in work order.
export function poRowCounts(
  rows: PoMonitorRow[],
): { status: PoRowStatus; label: string; count: number }[] {
  return PO_ROW_STATUSES.flatMap((status) => {
    const own = rows.filter((r) => r.status === status)
    return own.length > 0 ? [{ status, label: own[0].statusLabel, count: own.length }] : []
  })
}

export type PurchaseForm = {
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

export function emptyPurchaseForm(today: string): PurchaseForm {
  return {
    vendorId: null,
    vendorName: "",
    purchaseDate: today,
    expectedDate: "",
    receiptNo: "",
    shippingCost: "0",
    ppnAmount: "",
    notes: "",
    lines: [emptyLine("baris-1")],
  }
}

// Client PO by number.
export function poLabel(poNumber: string | undefined): string {
  return poNumber ? poName(poNumber) : "Belum ada No. PO"
}

// Which PO line it buys.
function poLine(poNumber?: string, lineNumber?: number, clientName?: string): string {
  const no = lineNumber === undefined ? "" : ` No. ${lineNumber}`
  return [`${poLabel(poNumber)}${no}`, clientName].filter(Boolean).join(", ")
}

// Untuk option text.
export function needLabel(n: PurchaseNeedRow): string {
  const base = `${poLine(n.poNumber, n.lineNumber, n.clientName)}, sisa ${formatNumber(n.needQty)} ${n.unitCode}`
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
      // Already ordered says how much.
      poLabel: toNum(n.needQty) > 0 ? poLine(n.poNumber, n.lineNumber, n.clientName) : needLabel(n),
      priceHint:
        n.vendorId !== vendor?.vendorId && n.vendorName
          ? `Vendor terakhirnya ${n.vendorName}. Isi harga vendor ini.`
          : undefined,
    })),
  }
}

export type NeedGroup = {
  // Null without a known vendor
  vendorId: number | null
  vendorName: string
  rows: PurchaseNeedRow[]
}

// One nota per vendor, unknown last.
export function groupNeeds(rows: PurchaseNeedRow[]): NeedGroup[] {
  const groups = new Map<number | null, NeedGroup>()
  for (const n of rows) {
    const vendorId = n.vendorId ?? null
    const g = groups.get(vendorId)
    if (g) g.rows.push(n)
    else groups.set(vendorId, { vendorId, vendorName: n.vendorName ?? "", rows: [n] })
  }
  return [...groups.values()].sort((a, b) => Number(!a.vendorId) - Number(!b.vendorId))
}

// Nothing left to type.
export function isReadyGroup(g: NeedGroup): boolean {
  return g.vendorId !== null && g.rows.length > 0 && g.rows.every((n) => toNum(n.unitCost) > 0)
}

// Beli Ulang, what is still missing.
export function formAgain(p: PurchaseRow, needs: PurchaseNeedRow[], today: string): PurchaseForm {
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

// PO lines another nota already ordered.
export function orderedElsewhere(
  form: PurchaseForm,
  needs: PurchaseNeedRow[],
  stored?: PurchaseRow,
): string | null {
  const names = needs.flatMap((n) => {
    const own = (stored?.lines ?? [])
      .filter((l) => l.poItemId === n.poItemId)
      .reduce((sum, l) => sum + toNum(l.poQty), 0)
    const typed = form.lines
      .filter((l) => l.poItemId === n.poItemId)
      .reduce((sum, l) => sum + toNum(l.qty), 0)
    const elsewhere = toNum(n.orderedQty) - own
    const left = toNum(n.qty) - toNum(n.coveredQty) - elsewhere
    return elsewhere > 0 && typed > left
      ? [`${n.itemName} (${formatNumber(elsewhere)} ${n.unitCode})`]
      : []
  })
  if (names.length === 0) return null
  return `Sudah dipesan di nota lain: ${names.join(", ")}. Simpan sekali lagi kalau memang mau membeli lebih.`
}

// Free goods are rare, so ask.
export function zeroPriced(form: PurchaseForm): string | null {
  const names = form.lines.filter((l) => toNum(l.unitPrice) === 0).map((l) => l.itemName)
  if (names.length === 0) return null
  return `Harga masih 0: ${names.join(", ")}. Simpan sekali lagi kalau memang gratis.`
}

export function formFromPurchase(p: PurchaseRow): PurchaseForm {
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

export function purchaseInput(form: PurchaseForm): PurchaseInput {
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
        unitPrice: l.unitPrice,
      }
      if (l.poItemId !== null) line.poItemId = l.poItemId
      return line
    }),
  }
}

type TopField =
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
  fields: Partial<Record<TopField, string>>
  lines: Record<number, Partial<Record<LineField, string>>>
}

const MONEY = /^\d+(\.\d{1,2})?$/

function money(v: string): boolean {
  return MONEY.test(v.trim())
}

export const EXPECTED_BEFORE = "Perkiraan tiba tidak boleh sebelum tanggal pembelian."

// Mirrors the API's checks.
export function purchaseErrors(form: PurchaseForm): PurchaseErrors {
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
  } else if (form.lines.length > 0 && preview(form).goodsZero) {
    fields.shippingCost = "Ongkir tidak dapat dibagi karena nilai barang 0."
  }
  if (form.lines.length === 0) fields.lines = "Tambahkan minimal satu baris."
  form.lines.forEach((l, i) => {
    const e: Partial<Record<LineField, string>> = {}
    if (l.itemId === null) e.item = "Pilih produk dari daftar."
    if (l.unitId === null) e.unit = "Pilih satuan dari daftar."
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
  "Pembelian ini baru saja diubah orang lain, jadi isian ini belum tersimpan. Buka notanya di tab lain untuk mencocokkan, lalu muat ulang halaman ini."
// Shown once fresh data is in
export const REFRESHED_PURCHASE =
  "Pembelian ini baru saja berubah. Datanya sudah diperbarui, periksa lalu ulangi."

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
    total: ((goods + shipping + Math.round(toNum(form.ppnAmount) * 100)) / 100).toFixed(2),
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

// Names goods that became stock.
export function receivedText(after: PurchaseRow): string {
  const extra = (after.lines ?? [])
    .filter((l) => l.kind === "goods" && toNum(l.stockQty) > 0)
    .map((l) => `${formatNumber(l.stockQty)} ${l.unitCode} ${l.itemName}`)
  return extra.length === 0
    ? "Barang diterima."
    : `Barang diterima. ${extra.join(", ")} masuk stok.`
}

export function movedText(status: PurchaseStatus): string {
  return isOpenPurchase(status)
    ? "Barang dialihkan ke stok, masuk saat barang diterima."
    : "Barang dipindahkan ke stok."
}

// Pindahkan ke Stok qty check.
export function moveError(qty: string, allocated: string): string | null {
  const n = Number(qty)
  if (!(n > 0)) return "Jumlah harus lebih dari 0."
  const max = Number(allocated)
  if (n > max) return `Paling banyak ${formatNumber(max)} sesuai bagian PO.`
  return null
}
