import type { DiscountLine } from "./discount"
import type { QuotationStatusLabel } from "./status"

export type Status = QuotationStatusLabel

export type ClientCard = {
  contactName?: string
  // Country code, shown by name
  country?: string
  phone?: string
  email?: string
  tkuId?: string
  referenceNumber?: string
  npwp?: string
  address?: string
}

// Who touched a line, when.
export type LineAuthor = { name: string; at: string }

export type ProductRow = {
  // Offered or requested catalog item
  itemId?: number
  // Stable line key
  lineId?: number
  impaCode: string
  name: string
  requestedImpa?: string
  requestedName?: string
  qty: number
  unit: string
  unitPrice: number
  unitProfit: number
  // Shown before saving only
  costPrice?: number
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
  name: string
  deadline: string
  unitPrice: number
  address?: string
  days?: number
}

type HistoryEntry = {
  date: string
  action: string
}

export type QuotationView = {
  id: string
  // False for roles seeing no harga jual.
  seesSelling: boolean
  version: number
  client: string
  clientId?: number
  clientCard?: ClientCard
  createdAt: string
  status: Status
  grandTotal: number
  subtotal: number
  otherTaxBase: number
  ppnAmount: number
  // Taxed at 12%, or sold without PPN
  ppnEnabled: boolean
  // Shipping taxed with the products
  shippingPpn: boolean
  totalDiscount: number
  discountPct?: number
  // A row per filed discount
  discounts: DiscountLine[]
  products: ProductRow[]
  shipping: ShippingRow
  history: HistoryEntry[]
}
