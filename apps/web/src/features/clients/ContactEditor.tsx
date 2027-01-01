import { useId } from "react"
import FieldError from "@/components/shared/FieldError"
import type { ContactFormValues } from "@/features/clients/contactForm"
import { ui } from "@/lib/ui"
import {
  contactReachError,
  optionalEmailError,
  optionalPhoneError,
  phoneInput,
} from "@/lib/validation"

type ContactEditorProps = {
  form: ContactFormValues
  onChange: (form: ContactFormValues) => void
  // Taken email refusal, until input changes.
  emailTaken: string
  saving: boolean
  onCancel: () => void
  onSave: () => void
}

// Add and edit form of a contact.
export default function ContactEditor({
  form,
  onChange,
  emailTaken,
  saving,
  onCancel,
  onSave,
}: ContactEditorProps) {
  const id = useId()
  const phoneError = optionalPhoneError(form.phone)
  const emailError = emailTaken || optionalEmailError(form.email)
  const named = Boolean(form.name.trim())
  // Asked once a name is typed.
  const reachError = named ? contactReachError(form.email, form.phone) : null
  const canSave = named && !phoneError && !emailError && !reachError

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <div className={ui.field}>
          <label htmlFor={`${id}-name`} className={ui.fieldLabel}>
            Nama <span className="text-error">*</span>
          </label>
          <input
            id={`${id}-name`}
            type="text"
            value={form.name}
            onChange={(e) => onChange({ ...form, name: e.target.value })}
            className={ui.fieldInput}
          />
        </div>
        <div className={ui.field}>
          <label htmlFor={`${id}-title`} className={ui.fieldLabel}>
            Jabatan
          </label>
          <input
            id={`${id}-title`}
            type="text"
            value={form.title}
            onChange={(e) => onChange({ ...form, title: e.target.value })}
            className={ui.fieldInput}
          />
        </div>
        <div>
          <div className={ui.field}>
            <label htmlFor={`${id}-phone`} className={ui.fieldLabel}>
              Nomor Telepon
            </label>
            <input
              id={`${id}-phone`}
              type="text"
              inputMode="tel"
              value={form.phone}
              aria-invalid={phoneError || reachError ? true : undefined}
              aria-describedby={`${id}-reach-error ${id}-phone-error`}
              onChange={(e) => onChange({ ...form, phone: phoneInput(e.target.value) })}
              className={ui.fieldInput}
            />
          </div>
          <FieldError id={`${id}-phone-error`} message={phoneError} />
        </div>
        <div>
          <div className={ui.field}>
            <label htmlFor={`${id}-email`} className={ui.fieldLabel}>
              Email
            </label>
            <input
              id={`${id}-email`}
              type="email"
              value={form.email}
              aria-invalid={emailError || reachError ? true : undefined}
              aria-describedby={`${id}-reach-error ${id}-email-error`}
              onChange={(e) => onChange({ ...form, email: e.target.value })}
              className={ui.fieldInput}
            />
          </div>
          <FieldError id={`${id}-email-error`} message={emailError} />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3">
        {reachError && (
          <span id={`${id}-reach-error`} className="mr-auto text-[13px] text-error">
            {reachError}
          </span>
        )}
        <button type="button" onClick={onCancel} className={ui.btnOutline}>
          Batal
        </button>
        <button
          type="button"
          disabled={!canSave || saving}
          onClick={onSave}
          className={ui.btnPrimary}
        >
          {saving ? "Menyimpan..." : "Simpan"}
        </button>
      </div>
    </div>
  )
}
