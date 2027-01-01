import { useId } from "react"
import { ui } from "@/lib/ui"
import { type ClientAddForm, fieldErrorCls, inputCls } from "./clientAddForm"

type ContactCardProps = {
  form: ClientAddForm
  onChange: (field: keyof ClientAddForm, value: string) => void
  isCompanyReady: boolean
  isContactNameFilled: boolean
  phoneError: string | null
  emailError: string | null
  // Neither phone nor email yet
  reachError: string | null
}

// Contact and technical card.
export default function ContactCard({
  form,
  onChange,
  isCompanyReady,
  isContactNameFilled,
  phoneError,
  emailError,
  reachError,
}: ContactCardProps) {
  const id = useId()
  const reachInvalid = reachError ? true : undefined
  return (
    <div className={ui.modalSection}>
      <div className={ui.modalSectionHeading}>Kontak</div>
      <div className={ui.field}>
        <label htmlFor={`${id}-name`} className={ui.fieldLabel}>
          Nama Narahubung <span className="text-error">*</span>
        </label>
        <input
          id={`${id}-name`}
          className={inputCls}
          type="text"
          placeholder="Nama lengkap narahubung"
          value={form.contactName}
          onChange={(e) => onChange("contactName", e.target.value)}
          disabled={!isCompanyReady}
        />
      </div>
      <p
        id={`${id}-reach`}
        aria-live="polite"
        className={`m-0 text-[13px] ${reachError ? "text-error" : "text-dark-600"}`}
      >
        {reachError ?? "Isi minimal 1: Nomor Telepon atau Email."}
      </p>
      <div className={ui.row2}>
        <div className={ui.field}>
          <label htmlFor={`${id}-phone`} className={ui.fieldLabel}>
            Nomor Telepon
          </label>
          <div className={ui.prefixWrap}>
            <input
              id={`${id}-phone`}
              className={ui.prefixInput}
              type="tel"
              placeholder="081234567890"
              value={form.phone}
              onChange={(e) => onChange("phone", e.target.value)}
              disabled={!isContactNameFilled}
              aria-invalid={phoneError ? true : reachInvalid}
              aria-describedby={`${id}-reach${phoneError ? ` ${id}-phone-error` : ""}`}
            />
          </div>
          {phoneError && (
            <span id={`${id}-phone-error`} className={fieldErrorCls}>
              {phoneError}
            </span>
          )}
        </div>
        <div className={ui.field}>
          <label htmlFor={`${id}-email`} className={ui.fieldLabel}>
            Email
          </label>
          <input
            id={`${id}-email`}
            className={inputCls}
            type="text"
            placeholder="klien@perusahaan.com"
            value={form.email}
            onChange={(e) => onChange("email", e.target.value)}
            disabled={!isContactNameFilled}
            aria-invalid={emailError ? true : reachInvalid}
            aria-describedby={`${id}-reach${emailError ? ` ${id}-email-error` : ""}`}
          />
          {emailError && (
            <span id={`${id}-email-error`} className={fieldErrorCls}>
              {emailError}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
