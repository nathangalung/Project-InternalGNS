import { useId, useState } from "react"
import FieldError from "@/components/shared/FieldError"
import FormActions from "@/components/shared/FormActions"
import LogoUpload from "@/components/shared/LogoUpload"
import Modal from "@/components/shared/Modal"
import NavTrail from "@/components/shared/NavTrail"
import PermanentDelete from "@/components/shared/PermanentDelete"
import RecordHeader from "@/components/shared/RecordHeader"
import StatusSwitch from "@/components/shared/StatusSwitch"
import UnsavedDialog from "@/components/shared/UnsavedDialog"
import { useMe } from "@/features/auth/hooks"
import * as clientsApi from "@/features/clients/api"
import ContactEditor from "@/features/clients/ContactEditor"
import {
  type ContactFormValues,
  contactEmailError,
  contactUpdateBody,
} from "@/features/clients/contactForm"
import {
  useClientContacts,
  useClientLogoDownloadUrl,
  useCreateContact,
  useDeleteClient,
  useDeleteContact,
  useUpdateClient,
  useUpdateContact,
  useUploadClientLogo,
} from "@/features/clients/hooks"
import CountryCombobox from "@/features/countries/CountryCombobox"
import { useNavTrail } from "@/hooks/useNavTrail"
import { useObjectUrl } from "@/hooks/useObjectUrl"
import { useRecordForm } from "@/hooks/useRecordForm"
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard"
import { errorMessage } from "@/lib/errors"
import { formErrors } from "@/lib/form-errors"
import { formatPhone } from "@/lib/format"
import { listCrumb } from "@/lib/nav-trail"
import { editsClients } from "@/lib/rbac"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import { validateAsset } from "@/lib/upload-validation"
import {
  CONTACT_REACH_ERROR,
  contactReachError,
  optionalEmailError,
  optionalNpwpError,
  optionalPhoneError,
  optionalTkuError,
  phoneInput,
} from "@/lib/validation"
import type { ClientRow } from "@/types/api"
import ClientQuotations from "./ClientQuotations"

type ClientDetailProps = {
  client: ClientRow
}

// Opened without a trail.
const fallback = [listCrumb("/clients")]

const inputCls = `${ui.fieldInput} ${ui.disabledField}`

const rowActionCls = `rounded-sm px-2 py-1.5 text-sm font-semibold hover:underline ${ui.focusRing}`

const NO_CONTACT: ContactFormValues = { name: "", phone: "", email: "", title: "" }

// Inputs the API can refuse.
const CLIENT_FIELDS = ["name", "phone", "email", "npwp", "tkuId"] as const

const MAIN_CONTACT_CHANGED =
  "Narahubung utama klien sudah berganti, jadi nomor telepon yang diketik belum disimpan. Periksa nomornya, lalu simpan lagi."

type ClientField = (typeof CLIENT_FIELDS)[number]

function formOf(c: ClientRow) {
  return {
    name: c.name,
    tkuId: c.tkuId ?? "",
    countryCode: c.countryCode,
    // Whose phone is typed.
    contactId: c.contactId,
    phone: c.contactPhone ?? "",
    email: c.email ?? "",
    npwp: c.npwp ?? "",
    address: c.address ?? "",
    isActive: c.isActive,
  }
}

export default function ClientDetail({ client }: ClientDetailProps) {
  // Finance input only reads a client
  const canEdit = editsClients(useMe().data?.role)
  const nav = useNavTrail(fallback)
  const removeClient = useDeleteClient()
  const { form, set, dirty, merged, restart } = useRecordForm(formOf(client))
  const { name, tkuId, countryCode, phone, email, npwp, address, isActive } = form
  // Picked logo preview
  const [logoPreview, setLogoPreview] = useState("")
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ClientField, string>>>({})
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null)
  const fid = useId()

  // Null while the add form is closed.
  const [newContact, setNewContact] = useState<ContactFormValues | null>(null)
  const [editing, setEditing] = useState<{ id: number; form: ContactFormValues } | null>(null)
  // Taken email refusal, until input changes.
  const [newEmailTaken, setNewEmailTaken] = useState("")
  const [editEmailTaken, setEditEmailTaken] = useState("")

  const updateClient = useUpdateClient()
  const uploadLogo = useUploadClientLogo()
  const { data: logoDownload } = useClientLogoDownloadUrl(client.id, client.logoObjectKey)
  const storedLogo = useObjectUrl(logoDownload?.downloadUrl)
  const logoDataUrl = logoPreview || storedLogo
  const { data: contactList = [], isError: contactsError } = useClientContacts(client.id)
  const createContact = useCreateContact()
  const updateContact = useUpdateContact()
  const deleteContact = useDeleteContact()

  // Deactivate, not delete.
  function confirmRemoveContact() {
    if (pendingDeleteId === null) return
    deleteContact.mutate(
      { companyId: client.id, contactId: pendingDeleteId },
      { onSettled: () => setPendingDeleteId(null) },
    )
  }

  const { blocker, release } = useUnsavedGuard(
    dirty || editing !== null || Boolean(newContact?.name),
  )

  // Server message wins until input changes.
  const phoneError = fieldErrors.phone || optionalPhoneError(phone)
  const emailError = fieldErrors.email || optionalEmailError(email)
  const npwpError = fieldErrors.npwp || optionalNpwpError(npwp, countryCode)
  const tkuError = fieldErrors.tkuId || optionalTkuError(tkuId, npwp, countryCode)

  const handleCancel = () => {
    restart(formOf(client))
    setFieldErrors({})
    setSubmitError(null)
  }

  const handleSubmit = async () => {
    setSubmitError(null)
    const errs: Partial<Record<ClientField, string>> = {}
    if (!name.trim()) errs.name = "Wajib diisi"
    if (phoneError) errs.phone = phoneError
    // Company email is not the contact's.
    else if (
      client.contactId &&
      phone !== (client.contactPhone ?? "") &&
      contactReachError(client.contactEmail ?? "", phone)
    ) {
      errs.phone = CONTACT_REACH_ERROR
    }
    if (emailError) errs.email = emailError
    if (npwpError) errs.npwp = npwpError
    // An old bad TKU stays.
    if (tkuError && (tkuId !== (client.tkuId ?? "") || npwp !== (client.npwp ?? ""))) {
      errs.tkuId = tkuError
    }
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs)
      return
    }
    try {
      const now = await clientsApi.get(client.id)
      const f = merged(formOf(now))
      // Phone lives on the main contact.
      if (f.phone !== (now.contactPhone ?? "")) {
        if (now.contactId !== form.contactId) {
          set({ contactId: now.contactId, phone: now.contactPhone ?? "" })
          setSubmitError(MAIN_CONTACT_CHANGED)
          return
        }
        if (now.contactId) {
          // Its own country stays.
          await clientsApi.updateContact(client.id, now.contactId, {
            name: now.contactName ?? f.name.trim(),
            phone: f.phone.trim() || undefined,
            countryCode: "",
          })
        } else if (f.phone.trim()) {
          await clientsApi.createContact(client.id, {
            name: f.name.trim(),
            phone: f.phone.trim(),
            countryCode: f.countryCode,
          })
        }
      }
      const saved = await updateClient.mutateAsync({
        id: client.id,
        input: {
          name: f.name.trim(),
          npwp: f.npwp.trim() || undefined,
          address: f.address.trim() || undefined,
          email: f.email.trim() || undefined,
          countryCode: f.countryCode,
          tkuId: f.tkuId.trim() || undefined,
          isActive: f.isActive,
        },
      })
      restart(formOf(saved))
      setFieldErrors({})
    } catch (err) {
      const split = formErrors(err, CLIENT_FIELDS, "Gagal menyimpan perubahan")
      setFieldErrors(split.fields)
      setSubmitError(split.banner)
    }
  }

  function closeNewContact() {
    setNewContact(null)
    setNewEmailTaken("")
  }

  function saveNewContact(f: ContactFormValues) {
    createContact.mutate(
      {
        companyId: client.id,
        input: {
          name: f.name.trim(),
          phone: f.phone.trim() || undefined,
          email: f.email.trim() || undefined,
          title: f.title.trim() || undefined,
          countryCode: client.countryCode,
        },
      },
      {
        onSuccess: closeNewContact,
        onError: (err) => {
          const taken = contactEmailError(err)
          setNewEmailTaken(taken ?? "")
          if (!taken) toast.error(errorMessage(err, "Gagal menyimpan narahubung."))
        },
      },
    )
  }

  function saveContact(contactId: number, country: string, f: ContactFormValues) {
    updateContact.mutate(
      { companyId: client.id, contactId, input: contactUpdateBody(f, country) },
      {
        onSuccess: () => setEditing(null),
        onError: (err) => setEditEmailTaken(contactEmailError(err) ?? ""),
      },
    )
  }

  // Preview, revert on failure.
  function handleLogoSelect(file: File) {
    try {
      validateAsset("clientLogo", file)
    } catch (err) {
      toast.error(errorMessage(err, "Logo tidak valid."))
      return
    }
    const previous = logoPreview
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === "string") setLogoPreview(reader.result)
    }
    reader.readAsDataURL(file)
    uploadLogo.mutate(
      { id: client.id, file },
      {
        onError: () => {
          reader.abort()
          setLogoPreview(previous)
        },
      },
    )
  }

  return (
    <div className={ui.pageContent}>
      <NavTrail current={`Klien ${client.name}`} fallback={fallback} />

      <RecordHeader
        name={client.name}
        isActive={client.isActive}
        media={
          <LogoUpload
            name={client.name}
            src={logoDataUrl}
            noun="klien"
            canEdit={canEdit}
            onPick={handleLogoSelect}
          />
        }
        meta={
          <p className="m-0 mt-1 text-sm text-dark-600">
            Nomor Klien <span className="tabular-nums text-dark-900">{client.number || "-"}</span>
          </p>
        }
        action={
          canEdit && (
            <PermanentDelete
              noun="klien"
              name={client.name}
              along="narahubungnya"
              deactivateHint="Untuk menonaktifkan, matikan Status Klien di halaman ini, lalu Simpan."
              onDelete={async () => {
                await removeClient.mutateAsync(client.id)
                release()
                nav.back()
              }}
            />
          )
        }
      />

      <section aria-labelledby={`${fid}-data`} className={`${ui.panel} flex flex-col gap-5`}>
        <h2 id={`${fid}-data`} className={ui.sectionTitle}>
          Data Klien
        </h2>

        <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
          <div>
            <div className={ui.field}>
              <label htmlFor={`${fid}-name`} className={ui.fieldLabel}>
                Nama Klien <span className="text-error">*</span>
              </label>
              <input
                id={`${fid}-name`}
                disabled={!canEdit}
                aria-invalid={Boolean(fieldErrors.name)}
                aria-describedby={fieldErrors.name ? `${fid}-name-error` : undefined}
                type="text"
                value={name}
                onChange={(e) => {
                  set({ name: e.target.value })
                  setFieldErrors((p) => ({ ...p, name: "" }))
                }}
                className={`${inputCls} ${fieldErrors.name ? "border-error" : ""}`}
              />
            </div>
            <FieldError id={`${fid}-name-error`} message={fieldErrors.name} />
          </div>

          <div className={ui.field}>
            <label htmlFor={`${fid}-country`} className={ui.fieldLabel}>
              Negara
            </label>
            <CountryCombobox
              code={countryCode}
              onCodeChange={(code) => {
                set({ countryCode: code })
                setFieldErrors((p) => ({ ...p, npwp: "", tkuId: "" }))
              }}
              triggerId={`${fid}-country`}
              disabled={!canEdit}
              triggerClassName={ui.selectBtn}
              fallback={countryCode}
              panelClassName="max-h-[260px] py-1"
            />
          </div>

          <div>
            <div className={ui.field}>
              <label htmlFor={`${fid}-npwp`} className={ui.fieldLabel}>
                NPWP
              </label>
              <input
                id={`${fid}-npwp`}
                disabled={!canEdit}
                type="text"
                value={npwp}
                placeholder="0000.0000.0000.0000"
                aria-invalid={npwpError ? true : undefined}
                aria-describedby={npwpError ? `${fid}-npwp-error` : undefined}
                onChange={(e) => {
                  set({ npwp: e.target.value })
                  setFieldErrors((p) => ({ ...p, npwp: "", tkuId: "" }))
                }}
                className={inputCls}
              />
            </div>
            <FieldError id={`${fid}-npwp-error`} message={npwpError} />
          </div>

          <div>
            <div className={ui.field}>
              <label htmlFor={`${fid}-tku`} className={ui.fieldLabel}>
                Nomor TKU
              </label>
              <input
                id={`${fid}-tku`}
                disabled={!canEdit}
                type="text"
                value={tkuId}
                aria-invalid={tkuError ? true : undefined}
                aria-describedby={tkuError ? `${fid}-tku-error` : undefined}
                onChange={(e) => {
                  set({ tkuId: e.target.value })
                  setFieldErrors((p) => ({ ...p, tkuId: "" }))
                }}
                className={inputCls}
              />
            </div>
            <FieldError id={`${fid}-tku-error`} message={tkuError} />
          </div>

          <div>
            <div className={ui.field}>
              <label htmlFor={`${fid}-phone`} className={ui.fieldLabel}>
                Nomor Telepon
              </label>
              <input
                id={`${fid}-phone`}
                disabled={!canEdit}
                type="text"
                inputMode="tel"
                value={phone}
                aria-invalid={phoneError ? true : undefined}
                aria-describedby={
                  phoneError
                    ? `${fid}-phone-error`
                    : client.contactName
                      ? `${fid}-phone-hint`
                      : undefined
                }
                onChange={(e) => {
                  set({ phone: phoneInput(e.target.value) })
                  setFieldErrors((p) => ({ ...p, phone: "" }))
                }}
                className={inputCls}
              />
            </div>
            <FieldError id={`${fid}-phone-error`} message={phoneError} />
            {!phoneError && client.contactName && (
              <p id={`${fid}-phone-hint`} className="m-0 mt-1.5 text-[13px] text-dark-600">
                Nomor narahubung utama, {client.contactName}.
              </p>
            )}
          </div>

          <div>
            <div className={ui.field}>
              <label htmlFor={`${fid}-email`} className={ui.fieldLabel}>
                Email
              </label>
              <input
                id={`${fid}-email`}
                disabled={!canEdit}
                type="email"
                value={email}
                aria-invalid={emailError ? true : undefined}
                aria-describedby={emailError ? `${fid}-email-error` : undefined}
                onChange={(e) => {
                  set({ email: e.target.value })
                  setFieldErrors((p) => ({ ...p, email: "" }))
                }}
                className={inputCls}
              />
            </div>
            <FieldError id={`${fid}-email-error`} message={emailError} />
          </div>

          <div className={`${ui.field} sm:col-span-2`}>
            <label htmlFor={`${fid}-address`} className={ui.fieldLabel}>
              Alamat Rinci
            </label>
            <textarea
              id={`${fid}-address`}
              disabled={!canEdit}
              value={address}
              onChange={(e) => set({ address: e.target.value })}
              rows={3}
              className={`${inputCls} resize-y font-sans`}
            />
          </div>
        </div>

        <StatusSwitch
          label="Status Klien"
          hint="Klien nonaktif tidak dapat dipakai untuk quotation baru. Quotation, PO, dan invoice yang sudah ada tidak berubah."
          on={isActive}
          onChange={(on) => set({ isActive: on })}
          disabled={!canEdit}
        />

        {submitError && (
          <div role="alert" className={ui.alert}>
            {submitError}
          </div>
        )}

        {canEdit && (
          <FormActions
            dirty={dirty}
            saving={updateClient.isPending}
            onCancel={handleCancel}
            onSave={handleSubmit}
          />
        )}
      </section>

      <section aria-labelledby={`${fid}-contacts`} className={`${ui.panel} flex flex-col gap-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id={`${fid}-contacts`} className={ui.sectionTitle}>
            Daftar Narahubung
          </h2>
          {canEdit && !newContact && (
            <button
              type="button"
              onClick={() => setNewContact(NO_CONTACT)}
              className={ui.btnOutline}
            >
              + Tambah Narahubung
            </button>
          )}
        </div>

        {newContact && (
          <ContactEditor
            form={newContact}
            onChange={(f) => {
              if (f.email !== newContact.email) setNewEmailTaken("")
              setNewContact(f)
            }}
            emailTaken={newEmailTaken}
            saving={createContact.isPending}
            onCancel={closeNewContact}
            onSave={() => saveNewContact(newContact)}
          />
        )}

        {contactList.length > 0 && (
          <ul className="m-0 list-none divide-y divide-dark-200 border-t border-dark-200 p-0">
            {contactList.map((c) =>
              editing?.id === c.id ? (
                <li key={c.id} className="py-4">
                  <ContactEditor
                    form={editing.form}
                    onChange={(f) => {
                      if (f.email !== editing.form.email) setEditEmailTaken("")
                      setEditing({ id: c.id, form: f })
                    }}
                    emailTaken={editEmailTaken}
                    saving={updateContact.isPending}
                    onCancel={() => setEditing(null)}
                    onSave={() => saveContact(c.id, c.countryCode, editing.form)}
                  />
                </li>
              ) : (
                <li
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 last:pb-0"
                >
                  {/* Own row on phones, actions below */}
                  <div className="min-w-0 flex-1 max-sm:basis-full">
                    <div className="break-words text-sm font-semibold text-dark-900">
                      {c.name}
                      {c.title && (
                        <span className="ml-2 text-[13px] font-normal text-dark-600">
                          {c.title}
                        </span>
                      )}
                    </div>
                    {(c.phone || c.email) && (
                      <div className="mt-0.5 flex flex-wrap gap-x-4 break-words text-[13px] text-dark-600">
                        {c.phone && <span>{formatPhone(c.dialCode, c.phone)}</span>}
                        {c.email && <span className="min-w-0 break-words">{c.email}</span>}
                      </div>
                    )}
                  </div>
                  {canEdit && (
                    <div className="-mx-2 flex shrink-0 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditEmailTaken("")
                          setEditing({
                            id: c.id,
                            form: {
                              name: c.name,
                              phone: c.phone ?? "",
                              email: c.email ?? "",
                              title: c.title ?? "",
                            },
                          })
                        }}
                        aria-label={`Ubah narahubung ${c.name}`}
                        className={`${rowActionCls} text-primary-700`}
                      >
                        Ubah
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDeleteId(c.id)}
                        aria-label={`Nonaktifkan narahubung ${c.name}`}
                        className={`${rowActionCls} text-error`}
                      >
                        Nonaktifkan
                      </button>
                    </div>
                  )}
                </li>
              ),
            )}
          </ul>
        )}

        {contactsError && <p className="m-0 text-sm text-error">Gagal memuat narahubung.</p>}

        {!contactsError && contactList.length === 0 && !newContact && (
          <p className="m-0 text-sm text-dark-600">Belum ada narahubung.</p>
        )}
      </section>

      <ClientQuotations clientId={client.id} />
      <UnsavedDialog blocker={blocker} />

      {pendingDeleteId !== null && (
        <Modal
          title="Nonaktifkan Narahubung Ini?"
          onClose={() => setPendingDeleteId(null)}
          className="max-w-[min(440px,92vw)]!"
          footer={
            <>
              <button
                type="button"
                className={ui.modalCancel}
                onClick={() => setPendingDeleteId(null)}
                disabled={deleteContact.isPending}
              >
                Batal
              </button>
              <button
                type="button"
                className={ui.modalSubmit}
                onClick={confirmRemoveContact}
                disabled={deleteContact.isPending}
              >
                {deleteContact.isPending ? "Memproses..." : "Nonaktifkan"}
              </button>
            </>
          }
        >
          <p className="m-0 text-sm leading-6 text-dark-600">
            Narahubung tidak lagi tampil di daftar ini dan tidak dapat dipilih untuk quotation baru.
            Dokumen yang sudah memakainya tidak berubah.
          </p>
        </Modal>
      )}
    </div>
  )
}
