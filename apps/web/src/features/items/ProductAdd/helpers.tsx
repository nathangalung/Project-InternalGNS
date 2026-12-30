import { ui } from "@/lib/ui"

// Request and offer fields.
export type ProductAddFormData = {
  requestedKodeImpa: string
  requestedNama: string
  kodeImpa: string
  nama: string
  jumlahProduk: string
  satuan: string
  namaVendor: string
  hargaBeli: string
  hargaJual: string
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
export type ProductAddInitialData = {
  kodeImpa: string
  nama: string
  requestedKodeImpa?: string
  requestedNama?: string
  jumlah: number
  satuan: string
  vendor: string
  // Null while blank
  hargaBeli: number | null
  hargaJual: number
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
}

export type VendorOption = {
  nama: string
  harga: number
  vendorId?: number
  vendorProductId?: number
  // Where this vendor sells the item
  storeUrl?: string
  // Quote older than six months
  expiredOn?: string
}

export type HistorisOption = {
  keterangan: string
  harga: number
}

export type CatalogItem = {
  id?: number
  kode: string
  nama: string
  defaultUnitId?: number
  // Stock on hand, "50 PCS"
  stock?: string
}

export type NewVendorForm = {
  nama: string
  narahubung: string
  telepon: string
  email: string
  link: string
  harga: string
}

export const EMPTY_VENDOR_FORM: NewVendorForm = {
  nama: "",
  narahubung: "",
  telepon: "",
  email: "",
  link: "",
  harga: "",
}

export type DropdownKey = "product" | "vendor"

export const INITIAL_FORM: ProductAddFormData = {
  requestedKodeImpa: "",
  requestedNama: "",
  kodeImpa: "",
  nama: "",
  jumlahProduk: "",
  satuan: "",
  namaVendor: "",
  hargaBeli: "",
  hargaJual: "",
}

export { formatNumber as formatRp } from "@/lib/format"

export function AddNewButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div className="mt-1 flex justify-end border-t border-[rgba(204,195,216,0.2)] pt-1">
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
        className={`inline-flex items-center gap-1 rounded-sm px-5 py-1 text-caption font-bold text-primary-700 ${ui.focusRing}`}
      >
        <svg
          aria-hidden="true"
          width="9"
          height="9"
          viewBox="0 0 9 9"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <line
            x1="4.5"
            y1="1"
            x2="4.5"
            y2="8"
            stroke="#630ED4"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <line
            x1="1"
            y1="4.5"
            x2="8"
            y2="4.5"
            stroke="#630ED4"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
        {label}
      </button>
    </div>
  )
}
