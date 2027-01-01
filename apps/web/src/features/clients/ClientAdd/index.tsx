import { useState } from "react"
import Modal from "@/components/shared/Modal"
import { contactEmailError } from "@/features/clients/contactForm"
import { useCreateClient, useCreateContact, useUploadClientLogo } from "@/features/clients/hooks"
import { errorMessage } from "@/lib/errors"
import { ui } from "@/lib/ui"
import {
  contactReachError,
  optionalAddressError,
  optionalEmailError,
  optionalNpwpError,
  optionalPhoneError,
  optionalTkuError,
} from "@/lib/validation"
import type { ClientRow } from "@/types/api"
import CompanyCard from "./CompanyCard"
import ContactCard from "./ContactCard"
import { type ClientAddForm, INITIAL_FORM, saveClientWithContact } from "./clientAddForm"
import LegalCard from "./LegalCard"

export type { ClientAddForm } from "./clientAddForm"

type ClientAddProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  // Saved row, for callers that select it.
  onSuccess?: (data: ClientAddForm, created: ClientRow) => void
}

// Client creation modal.
export default function ClientAdd({ open, onOpenChange, onSuccess }: ClientAddProps) {
  const [form, setForm] = useState<ClientAddForm>(INITIAL_FORM)
  const [logoFile, setLogoFile] = useState<File | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  // Taken email refusal, until input changes.
  const [emailTaken, setEmailTaken] = useState("")
  // Saved before a failed contact call.
  const [createdClient, setCreatedClient] = useState<ClientRow | null>(null)
  const createClient = useCreateClient()
  const createContact = useCreateContact()
  const uploadLogo = useUploadClientLogo()
  const isSaving = createClient.isPending || createContact.isPending
  // Saved client keeps company and legal fields.
  const isClientSaved = createdClient !== null

  if (!open) return null

  const isCompanyNameFilled = form.companyName.trim().length > 0
  // Optional, but validated once filled.
  const addressError = isCompanyNameFilled ? optionalAddressError(form.address) : null
  const isCompanyReady = isCompanyNameFilled && addressError === null

  const isContactNameFilled = isCompanyReady && form.contactName.trim().length > 0

  const phoneError = isContactNameFilled ? optionalPhoneError(form.phone) : null
  const emailError = isContactNameFilled ? emailTaken || optionalEmailError(form.email) : null
  // A channel the API accepts.
  const reachError = isContactNameFilled ? contactReachError(form.email, form.phone) : null
  // Optional, Indonesian NPWP is 16 digits.
  const npwpError = isContactNameFilled ? optionalNpwpError(form.npwp, form.countryCode) : null
  const tkuError = isContactNameFilled
    ? optionalTkuError(form.tku, form.npwp, form.countryCode)
    : null
  const isContactValid =
    isContactNameFilled &&
    reachError === null &&
    phoneError === null &&
    emailError === null &&
    npwpError === null &&
    tkuError === null

  function handleChange(field: keyof ClientAddForm, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }))
    if (field === "email") setEmailTaken("")
  }

  async function handleSubmit() {
    setSubmitError(null)
    try {
      const created = await saveClientWithContact(form, createdClient, {
        createClient: (input) => createClient.mutateAsync(input),
        createContact: (companyId, input) => createContact.mutateAsync({ companyId, input }),
        onCreated: setCreatedClient,
      })
      // Client exists, failed upload only toasts.
      if (logoFile) uploadLogo.mutate({ id: created.id, file: logoFile })
      onSuccess?.(form, created)
      setForm(INITIAL_FORM)
      setLogoFile(null)
      setCreatedClient(null)
      onOpenChange(false)
    } catch (err) {
      // Taken email shows on its input.
      const taken = contactEmailError(err)
      if (taken) {
        setEmailTaken(taken)
        return
      }
      setSubmitError(errorMessage(err, "Gagal menyimpan klien."))
    }
  }

  function handleCancel() {
    setForm(INITIAL_FORM)
    setLogoFile(null)
    setCreatedClient(null)
    setSubmitError(null)
    setEmailTaken("")
    onOpenChange(false)
  }

  return (
    <Modal
      title="Tambah Klien"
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
            disabled={!isContactValid || isSaving}
          >
            {isSaving ? "Menyimpan..." : "Simpan Data"}
          </button>
        </>
      }
    >
      <fieldset disabled={isClientSaved} className="m-0 min-w-0 border-0 p-0">
        <CompanyCard
          form={form}
          onChange={handleChange}
          onLogoFile={setLogoFile}
          isCompanyNameFilled={isCompanyNameFilled}
          addressError={addressError}
        />
      </fieldset>
      {isClientSaved && (
        <p role="status" className="text-sm text-dark-600">
          Klien sudah tersimpan tanpa narahubung. Perbaiki data narahubung, lalu simpan lagi.
        </p>
      )}
      <ContactCard
        form={form}
        onChange={handleChange}
        isCompanyReady={isCompanyReady}
        isContactNameFilled={isContactNameFilled}
        phoneError={phoneError}
        emailError={emailError}
        reachError={reachError}
      />
      <fieldset disabled={isClientSaved} className="m-0 min-w-0 border-0 p-0">
        <LegalCard
          form={form}
          onChange={handleChange}
          isContactNameFilled={isContactNameFilled}
          npwpError={npwpError}
          tkuError={tkuError}
        />
      </fieldset>
    </Modal>
  )
}
