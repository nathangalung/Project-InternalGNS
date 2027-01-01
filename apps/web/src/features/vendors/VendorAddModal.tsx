import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import StatusSwitch from "@/components/shared/StatusSwitch"
import { useCreateVendor } from "@/features/vendors/hooks"
import { errorMessage } from "@/lib/errors"
import { storeUrlError, vendorReachError } from "@/lib/store-link"
import { ui } from "@/lib/ui"
import {
  digitsOnly,
  optionalAddressError,
  optionalEmailError,
  optionalPhoneError,
} from "@/lib/validation"
import type { VendorRow } from "@/types/api"

const fieldErrorCls = "mt-1 block text-[13px] text-error"

const optionalCls = "text-[13px] font-normal text-dark-600"

const inputCls = `${ui.fieldInput} ${ui.disabledField}`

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
      setSubmitError(errorMessage(err, "Gagal menyimpan vendor."))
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
            {submitError && (
              <span role="alert" className="flex-1 text-[13px] text-error">
                {submitError}
              </span>
            )}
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
              Nama Vendor <span className="text-error">*</span>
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
            className={`m-0 text-[13px] ${reachError ? "text-error" : "text-dark-600"}`}
          >
            {reachError ?? "Isi minimal 1: Nomor Telepon, Email, Link Toko atau Alamat."}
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
          <StatusSwitch
            label="Status Aktif"
            hint="Vendor langsung bisa dipilih di quotation dan pembelian."
            on={isActive}
            onChange={setIsActive}
          />
        </div>
      </Modal>
    </div>
  )
}
