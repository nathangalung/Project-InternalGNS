import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import { useCreateVendor } from "@/features/vendors/hooks"
import { ApiError } from "@/lib/api-client"
import { storeUrlError, vendorReachError } from "@/lib/store-link"
import { ui } from "@/lib/ui"
import {
  digitsOnly,
  optionalAddressError,
  optionalEmailError,
  optionalPhoneError,
} from "@/lib/validation"
import type { VendorRow } from "@/types/api"

const fieldErrorCls = "mt-1 block text-xs text-error"

const optionalCls = "text-overline font-normal uppercase italic text-dark-600"

const inputCls = `${ui.fieldInput} placeholder:text-dark-500 ${ui.disabledField}`

type VendorAddModalProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess?: (vendor: VendorRow) => void
  // No dimming when stacked on another modal
  nested?: boolean
}

export default function VendorAddModal({
  open,
  onOpenChange,
  onSuccess,
  nested = false,
}: VendorAddModalProps) {
  const [name, setName] = useState("")
  const [contactName, setContactName] = useState("")
  const [phone, setPhone] = useState("")
  const [email, setEmail] = useState("")
  const [storeUrl, setStoreUrl] = useState("")
  const [address, setAddress] = useState("")
  const [isActive, setIsActive] = useState(true)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const fid = useId()

  const createVendor = useCreateVendor()
  const isSaving = createVendor.isPending

  if (!open) return null

  const isNameFilled = name.trim().length > 0
  // Checked once name is filled
  const check = <T,>(err: T) => (isNameFilled ? err : null)
  const phoneError = check(optionalPhoneError(phone))
  const emailError = check(optionalEmailError(email))
  const storeError = check(storeUrlError(storeUrl))
  const reachError = check(
    vendorReachError({ phone, email, storeUrl, location: address }, isActive),
  )
  const addressError = check(optionalAddressError(address))
  const canSubmit =
    isNameFilled && !phoneError && !emailError && !storeError && !reachError && !addressError

  const reset = () => {
    setName("")
    setContactName("")
    setPhone("")
    setEmail("")
    setStoreUrl("")
    setAddress("")
    setIsActive(true)
    setSubmitError(null)
  }

  const handleCancel = () => {
    if (isSaving) return
    reset()
    onOpenChange(false)
  }

  const handleSubmit = async () => {
    setSubmitError(null)
    if (!canSubmit) return

    try {
      // Blank values are left out.
      const created = await createVendor.mutateAsync({
        name: name.trim(),
        contactName: contactName.trim() || undefined,
        phone: phone.trim() || undefined,
        email: email.trim() || undefined,
        storeUrl: storeUrl.trim() || undefined,
        location: address.trim() || undefined,
        isActive,
      })
      onSuccess?.(created)
      reset()
      onOpenChange(false)
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message || "Gagal menyimpan vendor."
          : "Gagal menyimpan vendor."
      setSubmitError(msg)
    }
  }

  const reachInvalid = reachError ? true : undefined

  return (
    // Nested, drop the shared overlay dimming.
    <div
      className={
        nested ? "contents [&>div]:bg-transparent [&>div]:[backdrop-filter:none]" : "contents"
      }
    >
      <Modal
        title="Tambah Vendor Baru"
        onClose={handleCancel}
        footer={
          <>
            {submitError && <span className="flex-1 text-xs text-error">{submitError}</span>}
            <button
              type="button"
              className={ui.modalCancel}
              onClick={handleCancel}
              disabled={isSaving}
            >
              Batal
            </button>
            <button
              type="button"
              className={ui.modalSubmit}
              onClick={handleSubmit}
              disabled={!canSubmit || isSaving}
            >
              {isSaving ? "Menyimpan..." : "Simpan Vendor"}
            </button>
          </>
        }
      >
        <div className={ui.modalSection}>
          <div className={ui.field}>
            <label htmlFor={`${fid}-name`} className={ui.fieldLabel}>
              Nama Vendor <span className="text-primary-700">*</span>
            </label>
            <input
              className={inputCls}
              type="text"
              id={`${fid}-name`}
              placeholder="Masukkan nama resmi perusahaan"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className={ui.field}>
            <label htmlFor={`${fid}-contact`} className={ui.fieldLabel}>
              Nama Narahubung <span className={optionalCls}>(Opsional)</span>
            </label>
            <input
              className={inputCls}
              type="text"
              id={`${fid}-contact`}
              placeholder="Nama orang yang dihubungi"
              maxLength={255}
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              disabled={!isNameFilled}
            />
          </div>
        </div>

        <div className={ui.modalSection}>
          <div className={ui.modalSectionHeading}>Informasi Kontak</div>
          <p
            id={`${fid}-reach`}
            aria-live="polite"
            className={`m-0 text-xs ${reachError ? "text-error" : "text-dark-600"}`}
          >
            {reachError ?? "Isi minimal satu: Nomor Telepon, Email, Link Toko atau Alamat."}
          </p>
          <div className={ui.row2}>
            <div className={ui.field}>
              <label htmlFor={`${fid}-phone`} className={ui.fieldLabel}>
                Nomor Telepon
              </label>
              <input
                className={inputCls}
                type="tel"
                inputMode="numeric"
                id={`${fid}-phone`}
                placeholder="081234567890"
                value={phone}
                onChange={(e) => setPhone(digitsOnly(e.target.value))}
                disabled={!isNameFilled}
                aria-invalid={phoneError ? true : reachInvalid}
                aria-describedby={`${fid}-reach${phoneError ? ` ${fid}-phone-error` : ""}`}
              />
              {phoneError && (
                <span id={`${fid}-phone-error`} className={fieldErrorCls}>
                  {phoneError}
                </span>
              )}
            </div>
            <div className={ui.field}>
              <label htmlFor={`${fid}-email`} className={ui.fieldLabel}>
                Email
              </label>
              <input
                className={inputCls}
                type="text"
                id={`${fid}-email`}
                placeholder="example@vendor.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={!isNameFilled}
                aria-invalid={emailError ? true : reachInvalid}
                aria-describedby={`${fid}-reach${emailError ? ` ${fid}-email-error` : ""}`}
              />
              {emailError && (
                <span id={`${fid}-email-error`} className={fieldErrorCls}>
                  {emailError}
                </span>
              )}
            </div>
          </div>
          <div className={ui.field}>
            <label htmlFor={`${fid}-store`} className={ui.fieldLabel}>
              Link Toko
            </label>
            <input
              className={inputCls}
              type="url"
              id={`${fid}-store`}
              placeholder="https://toko.com/nama-vendor"
              value={storeUrl}
              onChange={(e) => setStoreUrl(e.target.value)}
              disabled={!isNameFilled}
              aria-invalid={storeError ? true : reachInvalid}
              aria-describedby={`${fid}-reach${storeError ? ` ${fid}-store-error` : ""}`}
            />
            {storeError && (
              <span id={`${fid}-store-error`} className={fieldErrorCls}>
                {storeError}
              </span>
            )}
          </div>
        </div>

        <div className={ui.modalSection}>
          <div className={ui.field}>
            <label htmlFor={`${fid}-address`} className={ui.fieldLabel}>
              Alamat
            </label>
            <textarea
              className={`${inputCls} resize-none font-sans leading-5`}
              id={`${fid}-address`}
              placeholder="Alamat lengkap kantor pusat atau operasional"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              rows={3}
              disabled={!isNameFilled}
              aria-invalid={addressError ? true : reachInvalid}
              aria-describedby={`${fid}-reach${addressError ? ` ${fid}-address-error` : ""}`}
            />
            {addressError && (
              <span id={`${fid}-address-error`} className={fieldErrorCls}>
                {addressError}
              </span>
            )}
          </div>
        </div>

        <div className={ui.modalSection}>
          <div className="flex items-center justify-between gap-3 rounded-md border border-[rgba(204,195,216,0.1)] bg-[#F2F4F6] px-3.5 py-2.5">
            <div className="flex-1">
              <div
                id={`${fid}-status`}
                className="text-[13px] font-bold leading-[18px] text-[#191C1E]"
              >
                Status Aktif
              </div>
              <div className="mt-0.5 text-xs font-normal leading-4 text-[#4A4455]">
                Vendor dapat langsung digunakan dalam transaksi procurement.
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsActive((a) => !a)}
              role="switch"
              aria-checked={isActive}
              aria-labelledby={`${fid}-status`}
              className={`relative h-[22px] w-10 shrink-0 cursor-pointer rounded-full transition-[background] duration-200 ease-[ease] motion-reduce:transition-none ${ui.focusRing} ${
                isActive ? "bg-primary-700" : "bg-dark-300"
              }`}
            >
              <span
                className={`absolute top-0.5 h-[18px] w-[18px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.15)] transition-[left] duration-200 ease-[ease] motion-reduce:transition-none ${
                  isActive ? "left-5" : "left-0.5"
                }`}
              />
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
