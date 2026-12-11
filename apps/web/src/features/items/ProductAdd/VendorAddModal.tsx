import { useId } from "react"
import Modal from "@/components/shared/Modal"
import MoneyInput from "@/components/shared/MoneyInput"
import { storeUrlError, vendorReachError } from "@/lib/store-link"
import { ui } from "@/lib/ui"
import { digitsOnly, optionalEmailError, optionalPhoneError } from "@/lib/validation"
import type { NewVendorForm } from "./helpers"

type VendorAddModalProps = {
  open: boolean
  form: NewVendorForm
  onChange: (next: NewVendorForm) => void
  onClose: () => void
  onSubmit: () => void
  isSaving?: boolean
  error?: string | null
}

const inputCls = `${ui.fieldInput} font-sans`

const optionalCls = "text-overline font-normal uppercase italic text-dark-600"

const errorCls = "mt-1 block text-xs text-error"

// Address lives on the vendor page.
const REACH_HINT = "Isi minimal satu: Nomor Telepon, Email atau Link Toko."

// New vendor inline modal.
export default function VendorAddModal({
  open,
  form,
  onChange,
  onClose,
  onSubmit,
  isSaving,
  error,
}: VendorAddModalProps) {
  const fid = useId()
  if (!open) return null
  const trimmed = form.nama.trim()
  const isHargaValid = Number(form.harga) > 0
  // Checked once name is filled
  const phoneError = trimmed ? optionalPhoneError(form.telepon) : null
  const emailError = trimmed ? optionalEmailError(form.email) : null
  const linkError = trimmed ? storeUrlError(form.link) : null
  // No address field here.
  const reach = { phone: form.telepon, email: form.email, storeUrl: form.link, location: "" }
  const reachError = trimmed && vendorReachError(reach, true) ? REACH_HINT : null
  const disableSubmit =
    !trimmed ||
    !isHargaValid ||
    Boolean(phoneError || emailError || linkError || reachError || isSaving)
  const reachInvalid = reachError ? true : undefined
  // Reach hint, plus own error.
  const describe = (key: string, err: string | null) =>
    `${fid}-reach${err ? ` ${fid}-${key}-error` : ""}`
  const set = (patch: Partial<NewVendorForm>) => onChange({ ...form, ...patch })
  return (
    <Modal
      title="Tambah Vendor Baru"
      onClose={onClose}
      className="max-w-[min(520px,92vw)]!"
      footer={
        <>
          {(error || (trimmed && !isHargaValid)) && (
            <span role="alert" className="flex-1 text-[12px] text-error">
              {error ?? "Harga beli harus lebih dari 0"}
            </span>
          )}
          <div className="flex gap-4 max-sm:w-full max-sm:*:flex-1 max-sm:*:px-4">
            <button type="button" className={ui.modalCancel} onClick={onClose} disabled={isSaving}>
              Batal
            </button>
            <button
              type="button"
              className={ui.modalSubmit}
              onClick={onSubmit}
              disabled={disableSubmit}
            >
              {isSaving ? "Menyimpan..." : "Simpan"}
            </button>
          </div>
        </>
      }
    >
      <div className={ui.modalSection}>
        <div className={ui.field}>
          <label htmlFor={`${fid}-name`} className={ui.fieldLabel}>
            Nama Vendor <span className="text-primary-700">*</span>
          </label>
          <input
            id={`${fid}-name`}
            className={inputCls}
            type="text"
            placeholder="Masukkan nama vendor"
            value={form.nama}
            onChange={(e) => set({ nama: e.target.value })}
          />
        </div>
        <div className={ui.field}>
          <label htmlFor={`${fid}-contact`} className={ui.fieldLabel}>
            Nama Narahubung <span className={optionalCls}>(Opsional)</span>
          </label>
          <input
            id={`${fid}-contact`}
            className={inputCls}
            type="text"
            maxLength={255}
            placeholder="Nama orang yang dihubungi"
            value={form.narahubung}
            onChange={(e) => set({ narahubung: e.target.value })}
          />
        </div>
        <p
          id={`${fid}-reach`}
          aria-live="polite"
          className={`m-0 text-xs ${reachError ? "text-error" : "text-dark-600"}`}
        >
          {REACH_HINT}
        </p>
        <div className={ui.row2}>
          <div className={ui.field}>
            <label htmlFor={`${fid}-phone`} className={ui.fieldLabel}>
              Nomor Telepon
            </label>
            <input
              id={`${fid}-phone`}
              className={inputCls}
              type="tel"
              inputMode="numeric"
              placeholder="081234567890"
              value={form.telepon}
              onChange={(e) => set({ telepon: digitsOnly(e.target.value) })}
              aria-invalid={phoneError ? true : reachInvalid}
              aria-describedby={describe("phone", phoneError)}
            />
            {phoneError && (
              <span id={`${fid}-phone-error`} className={errorCls}>
                {phoneError}
              </span>
            )}
          </div>
          <div className={ui.field}>
            <label htmlFor={`${fid}-email`} className={ui.fieldLabel}>
              Email
            </label>
            <input
              id={`${fid}-email`}
              className={inputCls}
              type="text"
              placeholder="example@vendor.com"
              value={form.email}
              onChange={(e) => set({ email: e.target.value })}
              aria-invalid={emailError ? true : reachInvalid}
              aria-describedby={describe("email", emailError)}
            />
            {emailError && (
              <span id={`${fid}-email-error`} className={errorCls}>
                {emailError}
              </span>
            )}
          </div>
        </div>
        <div className={ui.field}>
          <label htmlFor={`${fid}-link`} className={ui.fieldLabel}>
            Link Toko
          </label>
          <input
            id={`${fid}-link`}
            className={inputCls}
            type="url"
            placeholder="https://toko.com/nama-vendor"
            value={form.link}
            onChange={(e) => set({ link: e.target.value })}
            aria-invalid={linkError ? true : reachInvalid}
            aria-describedby={describe("link", linkError)}
          />
          {linkError && (
            <span id={`${fid}-link-error`} className={errorCls}>
              {linkError}
            </span>
          )}
        </div>
        <div className={ui.field}>
          <label htmlFor={`${fid}-price`} className={ui.fieldLabel}>
            Harga Beli (Rp) <span className="text-primary-700">*</span>
          </label>
          <MoneyInput
            id={`${fid}-price`}
            className={inputCls}
            placeholder="Masukkan harga beli"
            value={form.harga}
            onValueChange={(harga) => set({ harga })}
          />
        </div>
      </div>
    </Modal>
  )
}
