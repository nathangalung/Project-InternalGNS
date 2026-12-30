import type { DiscountLine } from "./discount"
import type { QuotationStatusLabel } from "./status"

export type Status = QuotationStatusLabel

export type ClientInfo = {
  narahubung?: string
  // Country code, shown by name
  country?: string
  phone?: string
  email?: string
  nomorTKU?: string
  referenceNumber?: string
  npwp?: string
  lokasi?: string
}

// Who touched a line, when.
export type LineAuthor = { name: string; at: string }

export type ProductRow = {
  // Offered or requested catalog item
  itemId?: number
  // Stable line key
  lineId?: number
  kode: string
  nama: string
  requestedKode?: string
  requestedNama?: string
  qty: number
  satuan: string
  hargaSatuan: number
  profitSatuan: number
  vendor?: string
  vendorId?: number
  // Link Produk, where the vendor sells it
  productUrl?: string
  // Link Toko, the vendor's own shop
  vendorStoreUrl?: string
  // Requested but not offered
  noOffer?: boolean
  // Draft line nobody checked yet
  unchecked?: boolean
  // Team only, never on PDFs
  internalNote?: string
  createdBy?: LineAuthor
  editedBy?: LineAuthor
}

export type ShippingRow = {
  nama: string
  deadline: string
  hargaSatuan: number
  alamat?: string
  hari?: number
}

type HistoryEntry = {
  date: string
  action: string
}

export type QuotationData = {
  id: string
  // False for roles seeing no harga jual.
  seesSelling: boolean
  version: number
  client: string
  clientId?: number
  clientInfo?: ClientInfo
  createdAt: string
  status: Status
  totalBayar: number
  subtotal: number
  dppNilaiLain: number
  ppnAmount: number
  // Taxed at 12%, or sold without PPN
  ppnEnabled: boolean
  // Shipping taxed with the products
  shippingPpn: boolean
  totalDiscount: number
  discountPct?: number
  // One row per filed discount
  discounts: DiscountLine[]
  products: ProductRow[]
  shipping: ShippingRow
  history: HistoryEntry[]
}
