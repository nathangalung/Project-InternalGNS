// Request and offer fields.
export type ProductAddForm = {
  requestedImpa: string
  requestedName: string
  impaCode: string
  name: string
  qty: string
  unit: string
  vendorName: string
  costPrice: string
  sellingPrice: string
  itemId?: number
  requestedItemId?: number
  vendorProductId?: number
  vendorId?: number
  // Link Produk as typed, absent while untouched
  productUrl?: string
  // Offered product's Jenis Produk
  kind?: string
  // Team only, blank clears
  internalNote?: string
}

// Stored row for form hydration.
export type ProductAddInitialLine = {
  impaCode: string
  name: string
  requestedImpa?: string
  requestedName?: string
  qty: number
  unit: string
  vendor: string
  // Null while blank
  costPrice: number | null
  sellingPrice: number
  itemId?: number
  requestedItemId?: number
  vendorId?: number
  vendorProductId?: number
  kind?: string
  // Typed Link Produk, not saved yet
  productUrl?: string
  // Import's name to create
  newName?: string
  internalNote?: string
  // PO line as stored
  source?: { offeredItemId?: number; unitId?: number }
}

export type VendorOption = {
  name: string
  price: number
  vendorId?: number
  vendorProductId?: number
  // Where this vendor sells the item
  storeUrl?: string
  // Quote older than 6 months
  expiredOn?: string
}

export type PriceHistoryOption = {
  label: string
  price: number
}

export type CatalogItem = {
  id?: number
  impaCode: string
  name: string
  defaultUnitId?: number
  // Stock on hand, "50 PCS"
  stock?: string
}

export type NewVendorForm = {
  name: string
  contactName: string
  phone: string
  email: string
  link: string
  price: string
}

export const EMPTY_VENDOR_FORM: NewVendorForm = {
  name: "",
  contactName: "",
  phone: "",
  email: "",
  link: "",
  price: "",
}

export type DropdownKey = "product" | "vendor"

export const INITIAL_FORM: ProductAddForm = {
  requestedImpa: "",
  requestedName: "",
  impaCode: "",
  name: "",
  qty: "",
  unit: "",
  vendorName: "",
  costPrice: "",
  sellingPrice: "",
}
