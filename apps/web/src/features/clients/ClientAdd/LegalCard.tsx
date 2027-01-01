import { useId } from "react"
import { ui } from "@/lib/ui"
import { digitsOnly } from "@/lib/validation"
import { type ClientAddForm, fieldErrorCls, inputCls, optionalCls } from "./clientAddForm"

type LegalCardProps = {
  form: ClientAddForm
  onChange: (field: keyof ClientAddForm, value: string) => void
  isContactNameFilled: boolean
  npwpError: string | null
  tkuError: string | null
}

// Legal identifiers card.
export default function LegalCard({
  form,
  onChange,
  isContactNameFilled,
  npwpError,
  tkuError,
}: LegalCardProps) {
  const id = useId()
  // Foreign tax ids may hold letters.
  const indonesian = form.countryCode === "" || form.countryCode.toUpperCase() === "IDN"
  return (
    <div className={ui.modalSection}>
      <div className={ui.modalSectionHeading}>Legalitas</div>
      <div className={ui.row2}>
        <div className={ui.field}>
          <label htmlFor={`${id}-npwp`} className={ui.fieldLabel}>
            NPWP <span className={optionalCls}>(Opsional)</span>
          </label>
          <input
            id={`${id}-npwp`}
            className={inputCls}
            type="text"
            inputMode={indonesian ? "numeric" : "text"}
            placeholder={indonesian ? "NPWP 16 digit" : "Nomor pajak pembeli"}
            value={form.npwp}
            onChange={(e) =>
              onChange("npwp", indonesian ? digitsOnly(e.target.value) : e.target.value)
            }
            disabled={!isContactNameFilled}
            aria-invalid={npwpError ? true : undefined}
            aria-describedby={npwpError ? `${id}-npwp-error` : undefined}
          />
          {npwpError && (
            <span id={`${id}-npwp-error`} className={fieldErrorCls}>
              {npwpError}
            </span>
          )}
        </div>
        <div className={ui.field}>
          <label htmlFor={`${id}-tku`} className={ui.fieldLabel}>
            Nomor TKU <span className={optionalCls}>(Opsional)</span>
          </label>
          <input
            id={`${id}-tku`}
            className={inputCls}
            type="text"
            inputMode="numeric"
            placeholder="Nomor TKU klien"
            value={form.tku}
            onChange={(e) => onChange("tku", digitsOnly(e.target.value))}
            disabled={!isContactNameFilled}
            aria-invalid={tkuError ? true : undefined}
            aria-describedby={tkuError ? `${id}-tku-error` : undefined}
          />
          {tkuError && (
            <span id={`${id}-tku-error`} className={fieldErrorCls}>
              {tkuError}
            </span>
          )}
        </div>
      </div>
      <p className="text-[13px] leading-5 text-dark-500">
        Nomor klien 4 digit diberikan otomatis setelah data disimpan.
      </p>
    </div>
  )
}
