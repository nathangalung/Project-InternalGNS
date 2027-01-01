import { formatDate, formatNumber, formatRupiah } from "@/lib/format"
import type { ItemStockHint, ItemVendorRow, LineRecommendation } from "@/types/api"
import type { ProductAddForm, VendorOption } from "./productAddForm"

// A vendor from the search.
type SearchedVendor = { id: number; name: string }

// Linked vendors first, server links the rest.
export function mergeVendorOptions(
  linked: VendorOption[],
  searched: SearchedVendor[],
): VendorOption[] {
  const priced = [...linked].sort((a, b) => {
    if (a.price > 0 && b.price > 0) return a.price - b.price
    return Number(b.price > 0) - Number(a.price > 0)
  })
  const seen = new Set(priced.map((v) => v.vendorId))
  const others = searched
    .filter((v) => !seen.has(v.id))
    .map((v) => ({ name: v.name, price: 0, vendorId: v.id }))
  return [...priced, ...others]
}

// Saved vendor stays pickable before items load.
export function withSavedVendors(
  linked: VendorOption[],
  saved: VendorOption[],
  sameItem: boolean,
): VendorOption[] {
  const known = new Set(linked.map((v) => v.vendorId))
  const missingVendors = saved
    .filter((v) => !known.has(v.vendorId))
    .map((v) => (sameItem ? v : { name: v.name, price: v.price, vendorId: v.vendorId }))
  return [...linked, ...missingVendors]
}

// Whole rupiah from a decimal.
function rupiah(v: string): string {
  const n = Number(v)
  return Number.isFinite(n) ? String(Math.round(n)) : ""
}

// Only fields the recommendation knows.
export function recommendationFields(rec: LineRecommendation): Partial<ProductAddForm> {
  const out: Partial<ProductAddForm> = {}
  if (rec.vendorName && rec.vendorId !== undefined) {
    out.vendorName = rec.vendorName
    out.vendorId = rec.vendorId
    out.vendorProductId = rec.vendorProductId
  }
  if (Number(rec.costPrice) > 0) out.costPrice = rupiah(rec.costPrice ?? "")
  // Unpriced or expired never carries over.
  else if (rec.costPrice || rec.costExpiredOn) out.costPrice = ""
  if (rec.sellingPrice) out.sellingPrice = rupiah(rec.sellingPrice)
  else if (rec.sellingExpiredOn) out.sellingPrice = ""
  return out
}

// Form fields at pick time.
export type AutofillBase = Pick<ProductAddForm, "vendorName" | "costPrice" | "sellingPrice">

// Late recommendations fill only untouched fields.
export function applyUntouched(
  form: ProductAddForm,
  base: AutofillBase,
  fields: Partial<ProductAddForm>,
): { form: ProductAddForm; applied: { cost: boolean; selling: boolean } } {
  const next = { ...form }
  if (fields.vendorName !== undefined && form.vendorName === base.vendorName) {
    next.vendorName = fields.vendorName
    next.vendorId = fields.vendorId
    next.vendorProductId = fields.vendorProductId
  }
  const cost = form.costPrice === base.costPrice ? fields.costPrice : undefined
  const selling = form.sellingPrice === base.sellingPrice ? fields.sellingPrice : undefined
  if (cost !== undefined) next.costPrice = cost
  if (selling !== undefined) next.sellingPrice = selling
  return { form: next, applied: { cost: cost !== undefined, selling: selling !== undefined } }
}

// Linked vendor, expired price dropped.
export function linkedVendorOption(r: ItemVendorRow): VendorOption {
  const price = r.costPrice ? Number(r.costPrice) : 0
  const expired = r.priceExpired && price > 0
  return {
    name: r.vendorName,
    price: expired ? 0 : price,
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

// An outlier cannot mislead.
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
  const own = costs.indexOf(cost)
  const known = costs.filter((c, i) => c > 0 && i !== own)
  if (known.length === 0) return undefined
  const usual = median(known)
  if (cost < usual * ODD_RATIO && usual < cost * ODD_RATIO) return undefined
  const per = unitCode ? ` per ${unitCode}` : ""
  return `Harga yang tercatat sekitar ${formatRupiah(usual)}${per}. Pastikan harga dan satuannya benar.`
}
