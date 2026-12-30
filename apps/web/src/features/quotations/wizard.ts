import type { ProductAddFormData } from "@/features/items/ProductAdd/helpers"
import { resolveUnit, type UnitIndex } from "@/features/units/match"
import {
  computeTaxBreakdown,
  discountShares,
  lineNet,
  type StepValue,
  sumRupiah,
} from "@/lib/format"
import { normalizeImpa } from "@/lib/impa"
import { isValidAddress, optionalAddressError } from "@/lib/validation"
import type { QuotationDetail } from "@/types/api"
import { toWizardProduct } from "./adapters"
import { type DiscountLine, filedLines, fromApiSteps, linesTotal, previewLines } from "./discount"
import { type LineProblem, parseQty, qtyIssue } from "./lines"
import type { LineAuthor } from "./types"

// One wizard product line.
export type ProductItem = {
  id: number
  itemId?: number
  requestedItemId?: number
  vendorId?: number
  vendorProductId?: number
  nama: string
  kodeImpa: string
  requestedNama: string
  requestedKodeImpa: string
  vendor: string
  jumlah: number
  satuan: string
  // Null while blank
  hargaBeli: number | null
  hargaJual: number
  // Requested but not offered (Tidak Ditawarkan)
  noOffer?: boolean
  // Absent keeps the stored link.
  productUrl?: string
  // Offered product's Jenis Produk
  kind?: string
  // False until someone checks
  checked?: boolean
  // Import's name to create
  newName?: string
  // Recommendation found stock
  inStock?: boolean
  // Team only, never on PDFs
  internalNote?: string
  createdBy?: LineAuthor
  editedBy?: LineAuthor
}

export const WIZARD_STEPS = [
  { n: 1, label: "KLIEN" },
  { n: 2, label: "PRODUK" },
  { n: 3, label: "PENGIRIMAN" },
  { n: 4, label: "RINGKASAN" },
]

export type WizardGates = {
  isAlamatOk: boolean
  isWaktuFilled: boolean
  isTenggatWaktuFilled: boolean
  hasContent: boolean
}

// Address optional on quotation, required at PO.
export function wizardGates(input: {
  shippingAddress: string
  shippingTime: string
  jatuhTempo: string
  berlakuSampai: string
  productCount: number
  addressRequired?: boolean
}): WizardGates {
  const isAlamatOk = input.addressRequired
    ? isValidAddress(input.shippingAddress)
    : optionalAddressError(input.shippingAddress) === null
  return {
    isAlamatOk,
    isWaktuFilled: isAlamatOk && input.shippingTime.trim().length > 0,
    isTenggatWaktuFilled: termsReady(input.jatuhTempo, input.berlakuSampai),
    hasContent: input.productCount > 0 || isValidAddress(input.shippingAddress),
  }
}

const DAYS_ERROR = "Isi jumlah hari dari 1 sampai 365."

// Whole days, blank passes.
export function daysError(typed: string): string | null {
  const t = typed.trim()
  if (t === "" || (/^\d+$/.test(t) && Number(t) >= 1 && Number(t) <= 365)) return null
  return DAYS_ERROR
}

// Days or free words, blank passes.
export function termsError(typed: string): string | null {
  const t = typed.trim()
  const count = /^(\d+)\s*(days?|hari)$/i.exec(t)?.[1]
  if (count) return daysError(count)
  return /^[^-].*\p{L}|^\p{L}/u.test(t) ? null : daysError(t)
}

// "30" -> "30 days", words stay.
export function termsInput(typed: string): string | undefined {
  const t = typed.trim()
  return /^\d+$/.test(t) ? `${Number(t)} days` : t || undefined
}

export function termsReady(terms: string, validity: string): boolean {
  return (
    terms.trim() !== "" &&
    validity.trim() !== "" &&
    termsError(terms) === null &&
    daysError(validity) === null
  )
}

// Typed numbers go as typed for validation.
export function validityInput(typed: string): number | undefined {
  const t = typed.trim()
  return t ? Number(t) : undefined
}

// total includes shipping, subTotal minus discount.
export type WizardSummary = {
  totalHargaBeli: number
  // Product lines before the discount
  productGross: number
  total: number
  nominalDiskon: number
  // One row per discount step
  discounts: DiscountLine[]
  subTotal: number
  dpp: number
  ppn: number
  grandTotal: number
  profit: number
}

// Mirrors server totals while editing.
export function wizardSummary(
  products: ProductItem[],
  discountPct: number,
  shippingCost: string,
  withPPN = true,
  shippingPpn = true,
  discountSteps: StepValue[] | null = null,
): WizardSummary {
  // Tidak Ditawarkan lines add nothing.
  const offered = products.filter((p) => !p.noOffer)
  const totalHargaBeli = offered.reduce((sum, p) => sum + (p.hargaBeli ?? 0) * p.jumlah, 0)
  // Per line, as the server stores.
  const gross = offered.map((p) => lineNet(p.jumlah, p.hargaJual))
  const grossTotal = sumRupiah(gross)
  const steps = discountSteps ? previewLines(discountSteps, grossTotal) : null
  // shortcut: preview caps, server refuses above.
  const shares = steps ? discountShares(Math.min(linesTotal(steps), grossTotal), gross) : null
  const nets = shares
    ? gross.map((g, i) => sumRupiah([g, -shares[i]]))
    : offered.map((p) => lineNet(p.jumlah, p.hargaJual, discountPct))
  const productNet = sumRupiah(nets)
  const nominalDiskon = sumRupiah(gross.map((g, i) => g - nets[i]))
  const shipping = Number(shippingCost) || 0
  const tax = shippingPpn
    ? computeTaxBreakdown([...nets, shipping], withPPN)
    : computeTaxBreakdown(nets, withPPN, shipping)
  return {
    totalHargaBeli,
    productGross: grossTotal,
    total: sumRupiah([tax.subtotal, nominalDiskon]),
    nominalDiskon,
    discounts: steps ?? filedLines(discountPct, nominalDiskon, undefined),
    subTotal: tax.subtotal,
    dpp: tax.dppNilaiLain,
    ppn: tax.ppnAmount,
    grandTotal: tax.grandTotal,
    profit: offered.length > 0 ? productNet - totalHargaBeli : 0,
  }
}

// Replaces in place, inserts, or appends.
export function upsertProduct(
  products: ProductItem[],
  editing: ProductItem | null,
  data: ProductAddFormData,
  // Line the new one goes above
  before?: number,
): ProductItem[] {
  const fields = productFields(data)
  if (editing) {
    return products.map((p) =>
      p.id === editing.id
        ? // Stock hint follows the product
          { ...p, ...fields, inStock: p.itemId === fields.itemId ? p.inStock : undefined }
        : p,
    )
  }
  const at = products.findIndex((p) => p.id === before)
  const line = { id: nextLineId(products), ...fields }
  return at < 0 ? [...products, line] : [...products.slice(0, at), line, ...products.slice(at)]
}

// Other lines shift, order kept.
export function moveLine(products: ProductItem[], id: number, position: number): ProductItem[] {
  const line = products.find((p) => p.id === id)
  if (!line) return products
  const rest = products.filter((p) => p.id !== id)
  return [...rest.slice(0, position - 1), line, ...rest.slice(position - 1)]
}

// Mirrors fn_quotation_move_line.
export function positionError(typed: string, total: number): string | null {
  const n = Number(typed)
  return typed.trim() && Number.isInteger(n) && n >= 1 && n <= total
    ? null
    : `Nomor harus antara 1 dan ${total}.`
}

// One past the highest id.
export function nextLineId(products: { id: number }[]): number {
  return products.reduce((m, p) => Math.max(m, p.id), 0) + 1
}

// Qty kept as typed for validation.
export function productFields(
  data: ProductAddFormData,
): Omit<ProductItem, "id" | "noOffer" | "checked" | "newName" | "createdBy" | "editedBy"> {
  const nama = data.nama.trim()
  return {
    itemId: data.itemId,
    requestedItemId: data.requestedItemId,
    vendorId: data.vendorId,
    vendorProductId: data.vendorProductId,
    nama,
    kodeImpa: normalizeImpa(data.kodeImpa),
    requestedNama: data.requestedNama.trim() || nama,
    requestedKodeImpa: normalizeImpa(data.requestedKodeImpa),
    vendor: data.namaVendor,
    jumlah: parseQty(data.jumlahProduk),
    satuan: data.satuan,
    hargaBeli: data.hargaBeli.trim() === "" ? null : Number(data.hargaBeli) || 0,
    hargaJual: Number(data.hargaJual) || 0,
    productUrl: data.productUrl,
    kind: data.kind,
    internalNote: data.internalNote?.trim(),
  }
}

// Unknown or retired units block saving.
export function unitIssue(satuan: string, unitByText: UnitIndex): string | null {
  // Same lookup as the submit.
  const unit = resolveUnit(unitByText, satuan)
  if (unit?.isActive) return null
  if (unit) return `Satuan ${unit.code} sudah tidak dipakai.`
  const code = satuan.trim()
  return code ? `Satuan "${code}" tidak dikenal.` : "Satuan belum diisi."
}

// Lines with an unknown unit.
export function countUnknownUnits(products: ProductItem[], unitByText: UnitIndex): number {
  return products.filter((p) => unitIssue(p.satuan, unitByText) !== null).length
}

// Lines a save refuses
export function linesToFix(
  products: ProductItem[],
  unitByText: UnitIndex,
  allowZeroQty = false,
): LineProblem[] {
  return products.flatMap((p, i) => {
    const problems: string[] = []
    if (qtyIssue(p.jumlah, allowZeroQty)) problems.push("jumlah")
    if (unitIssue(p.satuan, unitByText) !== null) problems.push("satuan")
    if (problems.length === 0) return []
    return [
      { id: p.id, position: i + 1, name: p.nama || p.requestedNama || "Tanpa nama", problems },
    ]
  })
}

// Values the wizard edits.
export type WizardSeed = {
  selectedClient: string
  selectedContactId: number | undefined
  discountPct: number
  // Stacked steps, else null
  discountSteps: StepValue[] | null
  products: ProductItem[]
  shippingAddress: string
  shippingTime: string
  shippingCost: string
  berlakuSampai: string
  jatuhTempo: string
  // The client's own RFQ or PO number
  clientRefNo: string
  // Taxed at 12%, or sold without PPN
  ppnEnabled: boolean
  // Shipping taxed with the products
  shippingPpn: boolean
}

// unitNameById resolves each unit code.
export function seedFromDetail(d: QuotationDetail, unitNameById: Map<number, string>): WizardSeed {
  const ship = d.items.find((it) => it.itemType === "shipping")
  const cost = Number(ship?.sellingPrice)
  const terms = d.paymentTerms ?? ""
  return {
    selectedClient: String(d.companyClientId),
    selectedContactId: d.contactId || undefined,
    discountPct: Number(d.discountPct) || 0,
    discountSteps: fromApiSteps(d.discountSteps),
    products: d.items
      .filter((it) => it.itemType === "product")
      .map((it, i) =>
        toWizardProduct(
          it,
          i + 1,
          it.unitId !== undefined ? (unitNameById.get(it.unitId) ?? "") : "",
        ),
      ),
    shippingAddress: ship?.shipDestination ?? "",
    shippingTime: ship?.shippingDays ? String(ship.shippingDays) : "",
    shippingCost: Number.isFinite(cost) ? String(cost) : "",
    berlakuSampai: d.validityDays ? String(d.validityDays) : "",
    // Words stay as stored
    jatuhTempo: /^(\d+) days$/.exec(terms)?.[1] ?? terms,
    clientRefNo: d.clientRefNo ?? "",
    ppnEnabled: d.ppnEnabled,
    shippingPpn: d.shippingPpn,
  }
}
