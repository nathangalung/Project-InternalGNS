import { formatDate, formatNumber, formatRupiah } from "@/lib/format"
import type { ItemStockHint, ItemVendorRow, LineRecommendation } from "@/types/api"
import type { ProductAddFormData, VendorOption } from "./helpers"

// A vendor from the search.
type SearchedVendor = { id: number; name: string }

// Linked vendors first, server links the rest.
export function mergeVendorOptions(
  linked: VendorOption[],
  searched: SearchedVendor[],
): VendorOption[] {
  const priced = [...linked].sort((a, b) => {
    if (a.harga > 0 && b.harga > 0) return a.harga - b.harga
    return Number(b.harga > 0) - Number(a.harga > 0)
  })
  const seen = new Set(priced.map((v) => v.vendorId))
  const others = searched
    .filter((v) => !seen.has(v.id))
    .map((v) => ({ nama: v.name, harga: 0, vendorId: v.id }))
  return [...priced, ...others]
}

// Saved vendor stays pickable before items load.
export function withSavedVendors(
  linked: VendorOption[],
  saved: VendorOption[],
  sameItem: boolean,
): VendorOption[] {
  const known = new Set(linked.map((v) => v.vendorId))
  const extra = saved
    .filter((v) => !known.has(v.vendorId))
    .map((v) => (sameItem ? v : { nama: v.nama, harga: v.harga, vendorId: v.vendorId }))
  return [...linked, ...extra]
}

// Whole rupiah from a decimal.
function rupiah(v: string): string {
  const n = Number(v)
  return Number.isFinite(n) ? String(Math.round(n)) : ""
}

// Only fields the recommendation knows.
export function recommendationFields(rec: LineRecommendation): Partial<ProductAddFormData> {
  const out: Partial<ProductAddFormData> = {}
  if (rec.vendorName && rec.vendorId !== undefined) {
    out.namaVendor = rec.vendorName
    out.vendorId = rec.vendorId
    out.vendorProductId = rec.vendorProductId
  }
  if (Number(rec.costPrice) > 0) out.hargaBeli = rupiah(rec.costPrice ?? "")
  // Unpriced or expired never carries over.
  else if (rec.costPrice || rec.costExpiredOn) out.hargaBeli = ""
  if (rec.sellingPrice) out.hargaJual = rupiah(rec.sellingPrice)
  else if (rec.sellingExpiredOn) out.hargaJual = ""
  return out
}

// Form fields at pick time.
export type AutofillBase = Pick<ProductAddFormData, "namaVendor" | "hargaBeli" | "hargaJual">

// Late recommendations fill only untouched fields.
export function applyUntouched(
  form: ProductAddFormData,
  base: AutofillBase,
  fields: Partial<ProductAddFormData>,
): { form: ProductAddFormData; applied: { beli: boolean; jual: boolean } } {
  const next = { ...form }
  if (fields.namaVendor !== undefined && form.namaVendor === base.namaVendor) {
    next.namaVendor = fields.namaVendor
    next.vendorId = fields.vendorId
    next.vendorProductId = fields.vendorProductId
  }
  const beli = form.hargaBeli === base.hargaBeli ? fields.hargaBeli : undefined
  const jual = form.hargaJual === base.hargaJual ? fields.hargaJual : undefined
  if (beli !== undefined) next.hargaBeli = beli
  if (jual !== undefined) next.hargaJual = jual
  return { form: next, applied: { beli: beli !== undefined, jual: jual !== undefined } }
}

// Linked vendor, expired price dropped.
export function linkedVendorOption(r: ItemVendorRow): VendorOption {
  const price = r.costPrice ? Number(r.costPrice) : 0
  const expired = r.priceExpired && price > 0
  return {
    nama: r.vendorName,
    harga: expired ? 0 : price,
    vendorId: r.vendorId,
    vendorProductId: r.vendorProductId,
    storeUrl: r.productUrl,
    ...(expired ? { expiredOn: r.lastQuotedAt ?? "" } : {}),
  }
}

// Stored vendor prices, expired included.
export function storedCosts(rows: ItemVendorRow[] | undefined): number[] {
  return (rows ?? []).map((r) => Number(r.costPrice ?? 0))
}

// Under an emptied expired price.
export function expiredNote(on: string): string {
  const when = on ? ` ${formatDate(on)}` : ""
  return `Harga terakhir${when} sudah lewat 6 bulan. Isi harga baru.`
}

export function stockText(stock: ItemStockHint[] | undefined): string {
  return (stock ?? []).map((s) => `${formatNumber(s.qty)} ${s.unitCode}`).join(", ")
}

// Stock hint, purchase while its price stands.
export function offerHint(rec: LineRecommendation | null | undefined, bought = true): string {
  const parts = (rec?.stock ?? []).map(
    (s) =>
      `Stok: ${formatNumber(s.qty)} ${s.unitCode}${s.avgCost ? `, rata-rata ${formatRupiah(s.avgCost)}` : ""}.`,
  )
  if (bought && rec?.purchasedOn)
    parts.push(`Harga beli dari pembelian ${formatDate(rec.purchasedOn)}.`)
  return parts.join(" ")
}

// Looks wrong from here.
const ODD_RATIO = 3

// One outlier cannot mislead.
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// Other unit with its prices
type OtherUnit = { code: string; costs: number[] }

// Warns, never blocks.
export function costWarning(
  cost: number,
  costs: number[],
  unitCode: string,
  other?: OtherUnit,
): string | undefined {
  if (!(cost > 0)) return undefined
  if (other?.costs.includes(cost)) {
    return `Harga ini sama dengan harga per ${other.code}. Pastikan ini harga per ${unitCode}.`
  }
  const known = costs.filter((c) => c > 0 && c !== cost)
  if (known.length === 0) return undefined
  const usual = median(known)
  if (cost < usual * ODD_RATIO && usual < cost * ODD_RATIO) return undefined
  const per = unitCode ? ` per ${unitCode}` : ""
  return `Harga yang tercatat sekitar ${formatRupiah(usual)}${per}. Pastikan harga dan satuannya benar.`
}
