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
import type { LookupFailure } from "@/lib/lookup"
import { productUrlError } from "@/lib/store-link"
import { dropdown, dropdownLabel, ui } from "@/lib/ui"
import { cn } from "@/lib/utils"
import { expiredNote } from "./autofill"
import {
  AddNewButton,
  type DropdownKey,
  formatRp,
  type HistorisOption,
  type ProductAddFormData,
  type VendorOption,
} from "./helpers"

type VendorPriceCardProps = {
  form: ProductAddFormData
  onChange: (field: keyof ProductAddFormData, value: string) => void
  onPickVendor: (vendor: VendorOption) => void
  onPickHistoris: (harga: number) => void
  vendorMatches: VendorOption[]
  exactVendor?: VendorOption
  vendorOpen: boolean
  historisOptions: HistorisOption[]
  setOpenDropdown: (key: DropdownKey | null) => void
  closeIfMatch: (key: DropdownKey) => void
  isJumlahFilled: boolean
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
  // Zero cost on a non Pengiriman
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
  onPickHistoris,
  vendorMatches,
  exactVendor,
  vendorOpen,
  historisOptions,
  setOpenDropdown,
  closeIfMatch,
  isJumlahFilled,
  canPickVendor = isJumlahFilled,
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
        !isJumlahFilled ? "opacity-60" : "opacity-100"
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
          Nama Vendor <span className="text-primary-700">*</span>
        </label>
        <Autocomplete
          value={form.namaVendor}
          onValueChange={(v, d) => {
            if (d.reason === "input-change") onChange("namaVendor", v)
          }}
          open={vendorOpen && canPickVendor}
          onOpenChange={(open) => (open ? setOpenDropdown("vendor") : closeIfMatch("vendor"))}
          disabled={!canPickVendor}
        >
          <AutocompleteInput
            id={vendorId}
            className={`font-sans ${ui.disabledField}`}
            placeholder={
              isJumlahFilled && !canPickVendor
                ? "Pilih produk offer dulu"
                : "Ketik atau pilih vendor"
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
                  const isActive = exactVendor?.nama === v.nama
                  return (
                    <AutocompleteItem key={v.nama} value={v.nama} onClick={() => onPickVendor(v)}>
                      <span className={dropdownLabel(isActive)}>{v.nama}</span>
                      {v.expiredOn !== undefined ? (
                        <span className="text-caption leading-6 text-[#92400E]">
                          Harga lewat 6 bulan
                        </span>
                      ) : v.harga > 0 ? (
                        <span className={priceCls(isActive)}>Rp{formatRp(v.harga)}</span>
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
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-dark-600">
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
            <p id={linkErrorId} className="m-0 text-[12px] text-error">
              {linkError}
            </p>
          )}
        </div>
      )}

      <div className={ui.row2}>
        <div className={ui.field}>
          <label htmlFor={buyId} className={ui.fieldLabel}>
            Harga Beli Satuan <span className="text-primary-700">*</span>
          </label>
          <MoneyInput
            id={buyId}
            className={`${ui.fieldInput} font-sans ${ui.disabledField} ${costError ? "border-error" : ""}`}
            placeholder="Masukkan harga beli"
            value={form.hargaBeli}
            onValueChange={(v) => onChange("hargaBeli", v)}
            disabled={!isVendorFilled}
            aria-invalid={costError ? true : undefined}
            aria-describedby={costError ? costErrorId : undefined}
          />
          {costError && (
            <p ref={reveal} id={costErrorId} className="m-0 text-[12px] text-error">
              {costError}
            </p>
          )}
          {costExpiredOn !== undefined && <ExpiredNote on={costExpiredOn} />}
          <p role="status" className="m-0 text-[12px] text-[#92400E] empty:hidden">
            {costWarning}
          </p>
        </div>
        {pricing && (
          <div className={ui.field}>
            <label htmlFor={sellId} className={ui.fieldLabel}>
              Harga Jual Satuan <span className="text-primary-700">*</span>
            </label>
            <MoneyInput
              id={sellId}
              className={`${ui.fieldInput} font-sans ${ui.disabledField}`}
              placeholder="Masukkan harga jual"
              value={form.hargaJual}
              onValueChange={(v) => onChange("hargaJual", v)}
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
              className={`relative flex w-full items-center justify-center rounded-md border px-6 py-[11px] text-sm font-bold ${ui.focusRing} ${
                isVendorFilled
                  ? "cursor-pointer border-[rgba(99,14,212,0.2)] bg-transparent text-primary-700"
                  : "cursor-not-allowed border-[rgba(99,14,212,0.1)] bg-[#F7F7F8] text-[#A386D6]"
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
                  {historisOptions.length === 0 && (
                    <div className={`px-5 py-2.5 ${dropdownLabel(false)}`}>
                      Belum ada riwayat harga.
                    </div>
                  )}
                  {historisOptions.map((h, i) => {
                    const isActive = form.hargaJual === String(h.harga)
                    return (
                      <Menu.Item
                        key={i}
                        className={cn(
                          dropdown().item(),
                          "outline-none data-highlighted:bg-dark-100",
                        )}
                        onClick={() => onPickHistoris(h.harga)}
                      >
                        <span className={dropdownLabel(isActive)}>{h.keterangan}</span>
                        <span className={priceCls(isActive)}>Rp{formatRp(h.harga)}</span>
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

      {pricing && (
        <div className={ui.field}>
          <span className={ui.fieldLabel}>Profit</span>
          <div
            className={`${ui.fieldInput} flex cursor-default items-center ${
              profit === 0 ? "text-dark-500" : "text-dark-900"
            } ${!isVendorFilled ? "bg-[#F7F7F8]" : ""}`}
          >
            {profit === 0
              ? "Otomatis terisi"
              : `${profit < 0 ? "-" : ""}Rp${formatRp(Math.abs(profit))} (${profitPct})`}
          </div>
        </div>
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
  return <p className="m-0 text-[12px] text-[#92400E]">{expiredNote(on)}</p>
}

// Price beside a row label.
function priceCls(active: boolean): string {
  return `text-caption leading-6 ${active ? "font-bold text-primary-700" : "font-normal text-[#4A4455]"}`
}
