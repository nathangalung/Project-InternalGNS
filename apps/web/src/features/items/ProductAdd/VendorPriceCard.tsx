import { Menu } from "@base-ui/react/menu"
import { useId } from "react"
import { CheckIcon } from "@/components/document/icons"
import LoadError from "@/components/shared/LoadError"
import MoneyInput from "@/components/shared/MoneyInput"
import StoreLink from "@/components/shared/StoreLink"
import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
} from "@/components/ui/autocomplete"
import { cn } from "@/lib/class-names"
import { formatNumber } from "@/lib/format"
import type { LookupFailure } from "@/lib/lookup"
import { productUrlError } from "@/lib/store-link"
import { dropdown, dropdownLabel, ui } from "@/lib/ui"
import { AddNewButton } from "./AddNewButton"
import { expiredNote } from "./autofill"
import type {
  DropdownKey,
  PriceHistoryOption,
  ProductAddForm,
  VendorOption,
} from "./productAddForm"

type VendorPriceCardProps = {
  form: ProductAddForm
  onChange: (field: keyof ProductAddForm, value: string) => void
  onPickVendor: (vendor: VendorOption) => void
  onPickHistoryPrice: (price: number) => void
  vendorMatches: VendorOption[]
  exactVendor?: VendorOption
  vendorOpen: boolean
  priceHistoryOptions: PriceHistoryOption[]
  setOpenDropdown: (key: DropdownKey | null) => void
  closeIfMatch: (key: DropdownKey) => void
  isQtyFilled: boolean
  // Needs a catalog offer first
  canPickVendor?: boolean
  isVendorFilled: boolean
  profit: number
  profitPct: string
  onAddVendorNew: () => void
  // Failed lookups
  vendorFailure?: LookupFailure | null
  historyFailure?: LookupFailure | null
  recommendationFailure?: LookupFailure | null
  // False when role sets no selling
  pricing?: boolean
  // Link Produk shown for the picked vendor
  linkUrl?: string
  // Absent unless the role writes the catalog
  onLinkChange?: (url: string) => void
  // Cost 0 on a non Pengiriman
  costError?: string
  // Price far from usual
  costWarning?: string
  // Quote date of emptied price
  costExpiredOn?: string
  sellingExpiredOn?: string
}

// Vendor and price card.
export default function VendorPriceCard({
  form,
  onChange,
  onPickVendor,
  onPickHistoryPrice,
  vendorMatches,
  exactVendor,
  vendorOpen,
  priceHistoryOptions,
  setOpenDropdown,
  closeIfMatch,
  isQtyFilled,
  canPickVendor = isQtyFilled,
  isVendorFilled,
  profit,
  profitPct,
  onAddVendorNew,
  vendorFailure = null,
  historyFailure = null,
  recommendationFailure = null,
  pricing = true,
  linkUrl = "",
  onLinkChange,
  costError,
  costWarning,
  costExpiredOn,
  sellingExpiredOn,
}: VendorPriceCardProps) {
  const vendorId = useId()
  const buyId = useId()
  const sellId = useId()
  const linkId = useId()
  const linkErrorId = useId()
  const costErrorId = useId()
  const linkError = onLinkChange ? productUrlError(linkUrl) : null
  return (
    <div
      className={`${ui.modalSection} transition-opacity duration-200 ease-[ease] ${
        !isQtyFilled ? "opacity-60" : "opacity-100"
      }`}
    >
      <div className={ui.modalSectionHeading}>Vendor dan Harga Beli</div>
      {recommendationFailure && (
        <LoadError
          message="Gagal memuat rekomendasi vendor dan harga."
          {...recommendationFailure}
        />
      )}

      <div className={ui.field}>
        <label htmlFor={vendorId} className={ui.fieldLabel}>
          Nama Vendor <span className="text-error">*</span>
        </label>
        <Autocomplete
          value={form.vendorName}
          onValueChange={(v, d) => {
            if (d.reason === "input-change") onChange("vendorName", v)
          }}
          open={vendorOpen && canPickVendor}
          onOpenChange={(open) => (open ? setOpenDropdown("vendor") : closeIfMatch("vendor"))}
          disabled={!canPickVendor}
        >
          <AutocompleteInput
            id={vendorId}
            className={`font-sans ${ui.disabledField}`}
            placeholder={
              isQtyFilled && !canPickVendor ? "Pilih produk offer dulu" : "Ketik atau pilih vendor"
            }
            onFocus={() => {
              if (canPickVendor) setOpenDropdown("vendor")
            }}
          />
          <AutocompleteContent>
            {vendorFailure && (
              <LoadError
                message="Gagal memuat vendor."
                className="px-5 py-2.5"
                {...vendorFailure}
              />
            )}
            {vendorMatches.length === 0 ? (
              !vendorFailure && (
                <div className={`px-5 py-2.5 ${dropdownLabel(false)}`}>
                  Vendor tidak ditemukan. Tambahkan vendor baru.
                </div>
              )
            ) : (
              <AutocompleteList>
                {vendorMatches.map((v) => {
                  const isActive = exactVendor?.name === v.name
                  return (
                    <AutocompleteItem key={v.name} value={v.name} onClick={() => onPickVendor(v)}>
                      <span className={dropdownLabel(isActive)}>{v.name}</span>
                      {v.expiredOn !== undefined ? (
                        <span className="text-[13px] leading-6 text-accent-800">
                          Harga lewat 6 bulan
                        </span>
                      ) : v.price > 0 ? (
                        <span className={priceCls(isActive)}>Rp{formatNumber(v.price)}</span>
                      ) : isActive ? (
                        <CheckIcon />
                      ) : null}
                    </AutocompleteItem>
                  )
                })}
              </AutocompleteList>
            )}
            <AddNewButton label="Tambah Vendor Baru" onClick={onAddVendorNew} />
          </AutocompleteContent>
        </Autocomplete>
        {exactVendor?.storeUrl && (
          <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-dark-600">
            Link produk <StoreLink url={exactVendor.storeUrl} />
          </span>
        )}
      </div>

      {exactVendor && onLinkChange && (
        <div className={ui.field}>
          <label htmlFor={linkId} className={ui.fieldLabel}>
            Link Produk <span className="font-normal text-dark-500">(Opsional)</span>
          </label>
          <input
            id={linkId}
            className={`${ui.fieldInput} font-sans ${linkError ? "border-error" : ""}`}
            type="url"
            placeholder="https://toko.com/produk/..."
            value={linkUrl}
            onChange={(e) => onLinkChange(e.target.value)}
            aria-invalid={linkError ? true : undefined}
            aria-describedby={linkError ? linkErrorId : undefined}
          />
          {linkError && (
            <p id={linkErrorId} className="m-0 text-[13px] text-error">
              {linkError}
            </p>
          )}
        </div>
      )}

      <div className={ui.row2}>
        <div className={ui.field}>
          <label htmlFor={buyId} className={ui.fieldLabel}>
            Harga Beli Satuan <span className="text-error">*</span>
          </label>
          <MoneyInput
            id={buyId}
            className={`${ui.fieldInput} font-sans ${ui.disabledField} ${costError ? "border-error" : ""}`}
            placeholder="Masukkan harga beli"
            value={form.costPrice}
            onValueChange={(v) => onChange("costPrice", v)}
            disabled={!isVendorFilled}
            aria-invalid={costError ? true : undefined}
            aria-describedby={costError ? costErrorId : undefined}
          />
          {costError && (
            <p ref={reveal} id={costErrorId} className="m-0 text-[13px] text-error">
              {costError}
            </p>
          )}
          {costExpiredOn !== undefined && <ExpiredNote on={costExpiredOn} />}
          <p role="status" className="m-0 text-[13px] text-accent-800 empty:hidden">
            {costWarning}
          </p>
        </div>
        {pricing && (
          <div className={ui.field}>
            <label htmlFor={sellId} className={ui.fieldLabel}>
              Harga Jual Satuan <span className="text-error">*</span>
            </label>
            <MoneyInput
              id={sellId}
              className={`${ui.fieldInput} font-sans ${ui.disabledField}`}
              placeholder="Masukkan harga jual"
              value={form.sellingPrice}
              onValueChange={(v) => onChange("sellingPrice", v)}
              disabled={!isVendorFilled}
            />
            {sellingExpiredOn !== undefined && <ExpiredNote on={sellingExpiredOn} />}
          </div>
        )}
      </div>

      {pricing && (
        <>
          <Menu.Root modal={false}>
            <Menu.Trigger
              disabled={!isVendorFilled}
              className={`relative flex w-full items-center justify-center rounded-md border px-6 py-[11px] text-sm font-semibold ${ui.focusRing} ${
                isVendorFilled
                  ? "cursor-pointer border-dark-300 bg-white text-dark-900 hover:bg-dark-50"
                  : "cursor-not-allowed border-dark-200 bg-dark-50 text-dark-500"
              }`}
            >
              <span>Riwayat Harga Jual</span>
              <svg
                aria-hidden="true"
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                className="absolute right-5"
              >
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner
                align="start"
                sideOffset={4}
                collisionAvoidance={{ side: "none" }}
                className="z-[110]"
              >
                <Menu.Popup
                  className={cn(
                    dropdown({ placement: "floating" }).panel(),
                    "max-h-(--available-height) w-(--anchor-width) overflow-y-auto outline-none",
                  )}
                >
                  {priceHistoryOptions.length === 0 && (
                    <div className={`px-5 py-2.5 ${dropdownLabel(false)}`}>
                      Belum ada riwayat harga.
                    </div>
                  )}
                  {priceHistoryOptions.map((h, i) => {
                    const isActive = form.sellingPrice === String(h.price)
                    return (
                      <Menu.Item
                        key={i}
                        className={cn(
                          dropdown().item(),
                          "outline-none data-highlighted:bg-dark-100",
                        )}
                        onClick={() => onPickHistoryPrice(h.price)}
                      >
                        <span className={dropdownLabel(isActive)}>{h.label}</span>
                        <span className={priceCls(isActive)}>Rp{formatNumber(h.price)}</span>
                      </Menu.Item>
                    )
                  })}
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
          {historyFailure && (
            <LoadError message="Gagal memuat riwayat harga jual." {...historyFailure} />
          )}
        </>
      )}

      {pricing && profit !== 0 && (
        <p className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm text-dark-600">
          Profit per Satuan
          <span className="font-semibold tabular-nums text-dark-900">
            {`${profit < 0 ? "-" : ""}Rp${formatNumber(Math.abs(profit))} (${profitPct})`}
          </span>
        </p>
      )}
    </div>
  )
}

// The footer would hide it.
function reveal(el: HTMLElement | null): void {
  el?.scrollIntoView({ block: "nearest" })
}

// Why the price is empty.
function ExpiredNote({ on }: { on: string }) {
  return <p className="m-0 text-[13px] text-accent-800">{expiredNote(on)}</p>
}

// Price beside a row label.
function priceCls(active: boolean): string {
  return `text-[13px] leading-6 ${active ? "font-semibold text-primary-700" : "font-normal text-dark-600"}`
}
