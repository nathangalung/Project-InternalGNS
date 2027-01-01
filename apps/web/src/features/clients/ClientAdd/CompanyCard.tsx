import { useId, useRef, useState } from "react"
import CountryCombobox from "@/features/countries/CountryCombobox"
import { errorMessage } from "@/lib/errors"
import { ui } from "@/lib/ui"
import { validateAsset } from "@/lib/upload-validation"
import {
  type ClientAddForm,
  fieldErrorCls,
  fieldHintCls,
  inputCls,
  optionalCls,
} from "./clientAddForm"

type CompanyCardProps = {
  form: ClientAddForm
  onChange: (field: keyof ClientAddForm, value: string) => void
  // The picked file, uploaded after save.
  onLogoFile: (file: File | null) => void
  isCompanyNameFilled: boolean
  addressError: string | null
}

// Company identity card.
export default function CompanyCard({
  form,
  onChange,
  onLogoFile,
  isCompanyNameFilled,
  addressError,
}: CompanyCardProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [logoError, setLogoError] = useState<string | null>(null)
  const id = useId()

  // Validate before previewing.
  function handleLogoSelect(file: File | undefined) {
    if (!file) return
    try {
      validateAsset("clientLogo", file)
    } catch (err) {
      setLogoError(errorMessage(err, "Logo tidak valid."))
      return
    }
    setLogoError(null)
    onLogoFile(file)
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === "string") onChange("logo", reader.result)
    }
    reader.readAsDataURL(file)
  }

  const logoActionCls = isCompanyNameFilled ? "cursor-pointer" : "cursor-not-allowed opacity-60"

  return (
    <div className={ui.modalSection}>
      <div className={ui.modalSectionHeading}>Identitas Perusahaan</div>
      <div className={ui.row2}>
        <div className={ui.field}>
          <label htmlFor={`${id}-name`} className={ui.fieldLabel}>
            Nama Perusahaan <span className="text-error">*</span>
          </label>
          <input
            id={`${id}-name`}
            className={inputCls}
            type="text"
            placeholder="Masukkan nama lengkap klien"
            value={form.companyName}
            onChange={(e) => onChange("companyName", e.target.value)}
          />
        </div>
        <div className={ui.field}>
          <label htmlFor={`${id}-country`} className={ui.fieldLabel}>
            Negara <span className="text-error">*</span>
          </label>
          <CountryCombobox
            code={form.countryCode}
            onCodeChange={(code) => onChange("countryCode", code)}
            triggerId={`${id}-country`}
            triggerClassName={ui.selectBtn}
            fallback="Pilih Negara"
            disabled={!isCompanyNameFilled}
          />
        </div>
      </div>
      <div className={ui.field}>
        <label htmlFor={`${id}-address`} className={ui.fieldLabel}>
          Alamat <span className={optionalCls}>(Opsional)</span>
        </label>
        <textarea
          id={`${id}-address`}
          className={`${inputCls} resize-none font-sans leading-5`}
          placeholder="Alamat lengkap operasional (min. 10 karakter)"
          value={form.address}
          onChange={(e) => onChange("address", e.target.value)}
          rows={3}
          disabled={!isCompanyNameFilled}
          aria-invalid={addressError ? true : undefined}
          aria-describedby={`${id}-address-hint`}
        />
        {addressError ? (
          <span id={`${id}-address-hint`} className={fieldErrorCls}>
            {addressError}
          </span>
        ) : (
          <span id={`${id}-address-hint`} className={fieldHintCls}>
            Wajib diisi sebelum PO diproses
          </span>
        )}
      </div>
      <div className={ui.field}>
        <span id={`${id}-logo`} className={ui.fieldLabel}>
          Logo <span className={optionalCls}>(Opsional)</span>
        </span>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          aria-labelledby={`${id}-logo`}
          onChange={(e) => {
            handleLogoSelect(e.target.files?.[0])
            e.target.value = ""
          }}
        />
        {form.logo ? (
          <div className="flex items-center gap-4 rounded-md border border-dark-200 p-3">
            <img
              src={form.logo}
              alt="Logo klien"
              className="h-16 w-16 flex-shrink-0 rounded-md bg-white object-cover"
            />
            <div className="flex-1 font-sans text-[13px] text-dark-600">Logo terpilih</div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={!isCompanyNameFilled}
              className={`rounded-md border border-dark-300 bg-white px-3.5 py-2 font-sans text-[13px] font-semibold text-dark-900 ${logoActionCls} ${ui.focusRing}`}
            >
              Ganti
            </button>
            <button
              type="button"
              onClick={() => {
                onChange("logo", "")
                onLogoFile(null)
              }}
              disabled={!isCompanyNameFilled}
              className={`rounded-md bg-transparent px-3.5 py-2 font-sans text-[13px] font-semibold text-error ${logoActionCls} ${ui.focusRing}`}
            >
              Hapus
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={!isCompanyNameFilled}
            className={`flex w-full flex-col items-center justify-center gap-1.5 rounded-md border border-dashed border-control bg-white p-5 font-sans transition-all duration-150 ${logoActionCls} ${ui.focusRing}`}
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--color-dark-400)"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="9" cy="9" r="2" />
              <path d="M21 15l-5-5L5 21" />
            </svg>
            <span className="text-[13px] font-semibold text-dark-600">Unggah logo perusahaan</span>
            <span className="text-[13px] text-dark-600">
              PNG, JPG, WEBP, atau GIF, maksimal 2 MB
            </span>
          </button>
        )}
        {logoError && (
          <span role="alert" className={fieldErrorCls}>
            {logoError}
          </span>
        )}
      </div>
    </div>
  )
}
