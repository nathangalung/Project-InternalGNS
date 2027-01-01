import { useId } from "react"
import { CheckIcon } from "@/components/document/icons"
import LoadError from "@/components/shared/LoadError"
import MoneyInput from "@/components/shared/MoneyInput"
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
import { AddNewButton } from "./AddNewButton"
import type { CatalogItem, DropdownKey, ProductAddForm } from "./productAddForm"

type IdentityCardProps = {
  form: ProductAddForm
  onChange: (field: keyof ProductAddForm, value: string) => void
  productCatalog: CatalogItem[]
  productMatches: CatalogItem[]
  productOpen: boolean
  unitOptions: string[]
  setOpenDropdown: (key: DropdownKey | null) => void
  closeIfMatch: (key: DropdownKey) => void
  isProductFilled: boolean
  isUnitFilled: boolean
  onAddProductNew: () => void
  onPickProduct?: (item: CatalogItem) => void
  onCopyRequestToOffer?: () => void
  // Salin ke Offer status and result
  copying?: boolean
  copyMessage?: { text: string; ok: boolean } | null
  // Request not in the catalog
  onCreateFromRequest?: () => void
  // Lowest qty the document takes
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

// A catalog row, code apart from name.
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
    <AutocompleteItem value={`${item.impaCode} ${item.name}`} onClick={onPick}>
      <span className="w-14 flex-shrink-0 text-[13px] font-semibold tabular-nums text-dark-500">
        {impaLabel(item.impaCode)}
      </span>
      <span className={`min-w-0 flex-1 ${dropdownLabel(active)}`}>{item.name}</span>
      {item.stock && (
        <span className="flex-shrink-0 text-[13px] font-semibold text-green-700">
          Stok {item.stock}
        </span>
      )}
      {active && <CheckIcon />}
    </AutocompleteItem>
  )
}

// An IMPA code box, typed or shown.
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
          placeholder="Bila ada"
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
  unitOptions,
  setOpenDropdown,
  closeIfMatch,
  isProductFilled,
  isUnitFilled,
  onAddProductNew,
  onPickProduct,
  onCopyRequestToOffer,
  copying = false,
  copyMessage = null,
  onCreateFromRequest,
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
  const canCopy = form.requestedName.trim().length > 0 && !copying && !requestImpaError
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
            value={form.requestedImpa}
            error={requestImpaError}
            onChange={(v) => onChange("requestedImpa", v)}
          />
          <div className={ui.field}>
            <label htmlFor={requestId} className={ui.fieldLabel}>
              Nama Produk Request <span className="text-error">*</span>
            </label>
            {/* The client's words, never a catalog pick. */}
            <input
              id={requestId}
              className={`${ui.fieldInput} font-sans`}
              type="text"
              placeholder="Ketik permintaan klien"
              value={form.requestedName}
              onChange={(e) => onChange("requestedName", e.target.value)}
            />
          </div>
        </div>
      </div>

      {onCopyRequestToOffer && (
        <div className="my-5 flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-[1_1_14rem]">
            <div className="text-[13px] text-dark-600">
              Salin produk request sebagai offer. Produk yang sama di katalog dipakai, kalau belum
              ada bisa dibuat sebagai produk baru.
            </div>
            {copyMessage && (
              <div
                role={copyMessage.ok ? "status" : "alert"}
                className={`mt-1 text-[13px] ${copyMessage.ok ? "text-green-700" : "text-error"}`}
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
            className={`${ui.btnOutline} flex-shrink-0`}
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
          <p className="m-0 mb-2 text-[13px] text-dark-500">
            Nama, kode dan jumlah ini yang dicetak di Surat Jalan dan Invoice.
          </p>
        )}

        <div className={ui.codeNameRow}>
          <CodeField
            label="Kode IMPA Offer"
            value={form.impaCode}
            error={offerCodeError}
            onChange={offerCodeEditable ? (v) => onChange("impaCode", v) : undefined}
          />
          <div className={ui.field}>
            <label htmlFor={offerId} className={ui.fieldLabel}>
              Nama Produk Offer <span className="text-error">*</span>
            </label>
            <Autocomplete
              value={form.name}
              onValueChange={(v, d) => {
                if (d.reason === "input-change") onChange("name", v)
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
                        key={p.id ?? p.name}
                        item={p}
                        active={p.id !== undefined && p.id === form.itemId && p.name === form.name}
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
          <p role="status" className="m-0 mt-1 text-[13px] text-green-700">
            {offerHint}
          </p>
        )}

        <div className={ui.row2}>
          <div className={ui.field}>
            <label htmlFor={unitId} className={ui.fieldLabel}>
              Satuan <span className="text-error">*</span>
            </label>
            <Select
              modal={false}
              value={form.unit || null}
              onValueChange={(v) => {
                if (v !== null) onChange("unit", v)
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
                {unitOptions.map((opt) => (
                  <SelectItem key={opt} value={opt}>
                    {opt}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className={ui.field}>
            <label htmlFor={qtyId} className={ui.fieldLabel}>
              Jumlah Produk <span className="text-error">*</span>
            </label>
            <MoneyInput
              id={qtyId}
              className={`${ui.fieldInput} font-sans ${ui.disabledField}`}
              placeholder="Masukkan jumlah produk"
              value={form.qty}
              onValueChange={(v) => onChange("qty", v)}
              disabled={!isUnitFilled}
            />
          </div>
        </div>
      </div>
    </>
  )
}
