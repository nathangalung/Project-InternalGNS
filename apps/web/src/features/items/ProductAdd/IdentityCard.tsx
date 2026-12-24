import { useId } from "react"
import { CheckIcon } from "@/components/document/icons"
import LoadError from "@/components/shared/LoadError"
import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
} from "@/components/ui/autocomplete"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { impaLabel } from "@/lib/impa"
import type { LookupFailure } from "@/lib/lookup"
import { dropdownLabel, linkAction, ui } from "@/lib/ui"
import {
  AddNewButton,
  type CatalogItem,
  type DropdownKey,
  type ProductAddFormData,
} from "./helpers"

type IdentityCardProps = {
  form: ProductAddFormData
  onChange: (field: keyof ProductAddFormData, value: string) => void
  productCatalog: CatalogItem[]
  productMatches: CatalogItem[]
  productOpen: boolean
  satuanOptions: string[]
  setOpenDropdown: (key: DropdownKey | null) => void
  closeIfMatch: (key: DropdownKey) => void
  isProductFilled: boolean
  isSatuanFilled: boolean
  onAddProductNew: () => void
  onPickProduct?: (item: CatalogItem) => void
  onCopyRequestToOffer?: () => void
  // Salin ke Offer status and result
  copying?: boolean
  copyMessage?: { text: string; ok: boolean } | null
  // Request not in the catalog
  onCreateFromRequest?: () => void
  // Lowest qty the document takes
  minQty?: number
  // Failed catalog lookup
  productFailure?: LookupFailure | null
  // Why the typed request code is refused
  requestImpaError?: string | null
  // PO prints its own code
  offerCodeEditable?: boolean
  offerCodeError?: string | null
  // Offer stock and purchase
  offerHint?: string
}

// One catalog row, code apart from name.
function CatalogOption({
  item,
  active,
  onPick,
}: {
  item: CatalogItem
  active: boolean
  onPick: () => void
}) {
  return (
    <AutocompleteItem value={`${item.kode} ${item.nama}`} onClick={onPick}>
      <span className="w-14 flex-shrink-0 text-xs font-bold tabular-nums text-dark-500">
        {impaLabel(item.kode)}
      </span>
      <span className={`min-w-0 flex-1 ${dropdownLabel(active)}`}>{item.nama}</span>
      {item.stock && (
        <span className="flex-shrink-0 text-xs font-semibold text-[#15803D]">
          Stok {item.stock}
        </span>
      )}
      {active && <CheckIcon />}
    </AutocompleteItem>
  )
}

// One IMPA code box, typed or shown.
function CodeField({
  label,
  value,
  error = null,
  onChange,
}: {
  label: string
  value: string
  error?: string | null
  // Absent shows the picked code read-only
  onChange?: (value: string) => void
}) {
  const id = useId()
  const errorId = useId()
  return (
    <div className={ui.field}>
      <label htmlFor={id} className={ui.fieldLabel}>
        {label}
      </label>
      {onChange ? (
        <input
          id={id}
          className={`${ui.fieldInput} font-sans ${error ? "border-error" : ""}`}
          type="text"
          inputMode="numeric"
          placeholder="Kosongkan bila tidak ada"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          id={id}
          className={`${ui.fieldInput} font-sans`}
          type="text"
          readOnly
          tabIndex={-1}
          value={impaLabel(value)}
        />
      )}
      {error && (
        <p id={errorId} className={ui.fieldError}>
          {error}
        </p>
      )}
    </div>
  )
}

// Product identity card.
export default function IdentityCard({
  form,
  onChange,
  productMatches,
  productOpen,
  satuanOptions,
  setOpenDropdown,
  closeIfMatch,
  isProductFilled,
  isSatuanFilled,
  onAddProductNew,
  onPickProduct,
  onCopyRequestToOffer,
  copying = false,
  copyMessage = null,
  onCreateFromRequest,
  minQty = 1,
  productFailure = null,
  requestImpaError = null,
  offerCodeEditable = false,
  offerCodeError = null,
  offerHint = "",
}: IdentityCardProps) {
  const requestId = useId()
  const offerId = useId()
  const unitId = useId()
  const qtyId = useId()
  const canCopy = form.requestedNama.trim().length > 0 && !copying && !requestImpaError
  // Per-field open and close.
  const openProps = (key: DropdownKey) => ({
    onOpenChange: (open: boolean) => (open ? setOpenDropdown(key) : closeIfMatch(key)),
  })
  return (
    <>
      <div className={ui.modalSection}>
        <div className={ui.modalSectionHeading}>Permintaan Klien (Request)</div>
        <div className={ui.codeNameRow}>
          <CodeField
            label="Kode IMPA Request"
            value={form.requestedKodeImpa}
            error={requestImpaError}
            onChange={(v) => onChange("requestedKodeImpa", v)}
          />
          <div className={ui.field}>
            <label htmlFor={requestId} className={ui.fieldLabel}>
              Nama Produk Request <span className="text-primary-700">*</span>
            </label>
            {/* The client's words, never a catalog pick. */}
            <input
              id={requestId}
              className={`${ui.fieldInput} font-sans`}
              type="text"
              placeholder="Ketik permintaan klien"
              value={form.requestedNama}
              onChange={(e) => onChange("requestedNama", e.target.value)}
            />
          </div>
        </div>
      </div>

      {onCopyRequestToOffer && (
        <div className="-mt-2 mb-2 flex items-center gap-3 rounded-md border border-dashed border-[rgba(99,14,212,0.25)] bg-[rgba(99,14,212,0.04)] px-3.5 py-2.5">
          <div
            className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-[rgba(99,14,212,0.12)] text-primary-700"
            aria-hidden
          >
            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 5v14" />
              <path d="M19 12l-7 7-7-7" />
            </svg>
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-caption font-semibold leading-[1.4] text-[#4A4455]">
              Salin produk request sebagai offer. Produk yang sama di katalog dipakai, kalau belum
              ada bisa dibuat sebagai produk baru.
            </div>
            {copyMessage && (
              <div
                role={copyMessage.ok ? "status" : "alert"}
                className={`mt-1 text-[12px] ${copyMessage.ok ? "text-[#15803D]" : "text-error"}`}
              >
                {copyMessage.text}
              </div>
            )}
            {onCreateFromRequest && (
              <button
                type="button"
                onClick={onCreateFromRequest}
                className={`mt-1 cursor-pointer border-0 bg-transparent p-0 ${linkAction}`}
              >
                Buat Produk Baru
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onCopyRequestToOffer}
            disabled={!canCopy}
            title="Pakai produk request sebagai offer"
            className={`inline-flex flex-shrink-0 items-center gap-1.5 rounded-sm px-3.5 py-2 text-[12px] font-semibold transition-colors duration-150 ${ui.focusRing} ${
              canCopy
                ? "cursor-pointer bg-primary-700 text-white"
                : "cursor-not-allowed bg-[rgba(99,14,212,0.18)] text-[rgba(99,14,212,0.55)]"
            }`}
          >
            <svg
              aria-hidden="true"
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
            {copying ? "Menyalin..." : "Salin ke Offer"}
          </button>
        </div>
      )}

      <div className={ui.modalSection}>
        <div className={ui.modalSectionHeading}>Produk yang Ditawarkan (Offer)</div>
        {offerCodeEditable && (
          <p className="m-0 mb-2 text-xs text-dark-500">
            Nama, kode dan jumlah ini yang dicetak di Surat Jalan dan Invoice.
          </p>
        )}

        <div className={ui.codeNameRow}>
          <CodeField
            label="Kode IMPA Offer"
            value={form.kodeImpa}
            error={offerCodeError}
            onChange={offerCodeEditable ? (v) => onChange("kodeImpa", v) : undefined}
          />
          <div className={ui.field}>
            <label htmlFor={offerId} className={ui.fieldLabel}>
              Nama Produk Offer <span className="text-primary-700">*</span>
            </label>
            <Autocomplete
              value={form.nama}
              onValueChange={(v, d) => {
                if (d.reason === "input-change") onChange("nama", v)
              }}
              open={productOpen}
              {...openProps("product")}
            >
              <AutocompleteInput
                id={offerId}
                className="font-sans"
                placeholder="Cari nama atau kode IMPA"
                onFocus={() => setOpenDropdown("product")}
              />
              <AutocompleteContent>
                {productFailure ? (
                  <LoadError
                    message="Gagal memuat katalog produk."
                    className="px-5 py-2.5"
                    {...productFailure}
                  />
                ) : productMatches.length === 0 ? (
                  <div className={`px-5 py-2.5 ${dropdownLabel(false)}`}>Tidak ada hasil</div>
                ) : (
                  <AutocompleteList>
                    {productMatches.map((p) => (
                      <CatalogOption
                        key={p.id ?? p.nama}
                        item={p}
                        active={p.id !== undefined && p.id === form.itemId && p.nama === form.nama}
                        onPick={() => {
                          onPickProduct?.(p)
                          setOpenDropdown(null)
                        }}
                      />
                    ))}
                  </AutocompleteList>
                )}
                <AddNewButton label="Tambah Produk Baru" onClick={onAddProductNew} />
              </AutocompleteContent>
            </Autocomplete>
          </div>
        </div>
        {offerHint && (
          <p role="status" className="m-0 mt-1 text-[12px] text-[#15803D]">
            {offerHint}
          </p>
        )}

        <div className={ui.row2}>
          <div className={ui.field}>
            <label htmlFor={unitId} className={ui.fieldLabel}>
              Satuan <span className="text-primary-700">*</span>
            </label>
            <Select
              modal={false}
              value={form.satuan || null}
              onValueChange={(v) => {
                if (v !== null) onChange("satuan", v)
              }}
              disabled={!isProductFilled}
            >
              <SelectTrigger
                id={unitId}
                // Disabled and empty keeps the dark placeholder.
                className={isProductFilled ? undefined : "data-placeholder:text-dark-900"}
              >
                <SelectValue placeholder="Pilih satuan" />
              </SelectTrigger>
              <SelectContent>
                {satuanOptions.map((opt) => (
                  <SelectItem key={opt} value={opt}>
                    {opt}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className={ui.field}>
            <label htmlFor={qtyId} className={ui.fieldLabel}>
              Jumlah Produk <span className="text-primary-700">*</span>
            </label>
            <input
              id={qtyId}
              className={`${ui.fieldInput} font-sans ${ui.disabledField}`}
              type="number"
              min={minQty}
              placeholder="Masukkan jumlah produk"
              value={form.jumlahProduk}
              onChange={(e) => onChange("jumlahProduk", e.target.value)}
              disabled={!isSatuanFilled}
            />
          </div>
        </div>
      </div>
    </>
  )
}
