import { useId, useState } from "react"
import FieldError from "@/components/shared/FieldError"
import { contactEmailError, contactUpdateBody } from "@/features/clients/contactForm"
import { useUpdateContact } from "@/features/clients/hooks"
import { ui } from "@/lib/ui"
import { contactReachError, optionalEmailError, optionalPhoneError } from "@/lib/validation"
import type { ContactRow } from "@/types/api"

type ContactCompletionProps = {
  clientId: number
  contact: ContactRow
}

// Completes a contact lacking email and phone.
export default function ContactCompletion({ clientId, contact }: ContactCompletionProps) {
  const fid = useId()
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState("")
  const [taken, setTaken] = useState("")
  const update = useUpdateContact()

  const emailError = taken || optionalEmailError(email)
  const phoneError = optionalPhoneError(phone)
  const canSave = !emailError && !phoneError && !contactReachError(email, phone)

  function save() {
    if (!canSave) return
    update.mutate(
      {
        companyId: clientId,
        contactId: contact.id,
        input: contactUpdateBody(
          { name: contact.name, phone, email, title: contact.title ?? "" },
          contact.countryCode,
        ),
      },
      { onError: (err) => setTaken(contactEmailError(err) ?? "") },
    )
  }

  return (
    <div className="mt-3 rounded-md border border-warning/40 bg-warning/6 p-4">
      <p className="m-0 mb-3 text-[13px] font-semibold text-accent-800">
        {contact.name} belum bisa dihubungi. Lengkapi email atau nomor teleponnya dulu.
      </p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3">
        <div className={ui.field}>
          <label htmlFor={`${fid}-email`} className={ui.fieldLabel}>
            Email
          </label>
          <input
            id={`${fid}-email`}
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              setTaken("")
            }}
            aria-invalid={emailError ? true : undefined}
            aria-describedby={emailError ? `${fid}-email-error` : undefined}
            placeholder="email@perusahaan.com"
            className={ui.fieldInput}
          />
          <FieldError id={`${fid}-email-error`} message={emailError} />
        </div>
        <div className={ui.field}>
          <label htmlFor={`${fid}-phone`} className={ui.fieldLabel}>
            Nomor Telepon
          </label>
          <input
            id={`${fid}-phone`}
            inputMode="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            aria-invalid={phoneError ? true : undefined}
            aria-describedby={phoneError ? `${fid}-phone-error` : undefined}
            placeholder="081234567890"
            className={ui.fieldInput}
          />
          <FieldError id={`${fid}-phone-error`} message={phoneError} />
        </div>
      </div>
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          onClick={save}
          disabled={!canSave || update.isPending}
          className={ui.btnPrimary}
        >
          {update.isPending ? "Menyimpan..." : "Simpan Narahubung"}
        </button>
      </div>
    </div>
  )
}
