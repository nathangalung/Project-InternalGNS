import { useId, useRef, useState } from "react"
import EntityLink from "@/components/shared/EntityLink"
import NavTrail from "@/components/shared/NavTrail"
import Pagination from "@/components/shared/Pagination"
import PermanentDelete from "@/components/shared/PermanentDelete"
import StoreLink from "@/components/shared/StoreLink"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { useMe } from "@/features/auth/hooks"
import {
  useDeleteVendor,
  useUpdateVendor,
  useUploadVendorLogo,
  useVendorItems,
  useVendorLogoDownloadUrl,
} from "@/features/vendors/hooks"
import { useNavTrail } from "@/hooks/useNavTrail"
import { useObjectUrl } from "@/hooks/useObjectUrl"
import { logoBackground } from "@/lib/avatar"
import { errorMessage } from "@/lib/errors"
import { formatRupiah } from "@/lib/format"
import { impaLabel } from "@/lib/impa"
import { listCrumb } from "@/lib/nav-trail"
import { canWriteCatalog, seesCost } from "@/lib/rbac"
import { storeUrlError as typedStoreUrlError, vendorReachError } from "@/lib/store-link"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import { validateAsset } from "@/lib/upload-validation"
import { useListScreen, usePageWithin } from "@/lib/useListScreen"
import { digitsOnly, optionalEmailError, optionalPhoneError } from "@/lib/validation"
import type { VendorRow } from "@/types/api"
import { vendorItemsSchema } from "./list-search"
import VendorQuotations from "./VendorQuotations"
import { vendorFormErrors } from "./vendor-form"

type VendorDetailProps = {
  vendor: VendorRow
}

// Opened without a trail.
const fallback = [listCrumb("/vendors")]

function vendorInitials(name: string): string {
  const parts = name
    .replace(/^PT\.?\s+/i, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return "?"
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

const labelCls =
  "mb-2 block text-[10px] font-bold uppercase leading-[15px] tracking-[1px] text-[#4A4455]"

const optionalCls = "font-normal italic"

// Field shell, height and radius vary.
const inputBase = `w-full border-[1.5px] bg-[#F2F4F6] px-4 py-3 text-sm font-medium text-[#191C1E] outline-none transition-[border-color] duration-150 ${ui.fieldFocus}`

// Single-line field, red when invalid.
function fieldCls(invalid: boolean): string {
  return `${inputBase} h-11 rounded-md ${invalid ? "border-[#DC2626]" : "border-transparent"}`
}

const gridCls = "grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-6"

const REACH_HINT = "Isi minimal satu: Nomor Telepon, Email, Link Toko atau Alamat."

// Joins the ids that apply.
function describedBy(...ids: (string | false | null | undefined)[]): string | undefined {
  return ids.filter(Boolean).join(" ") || undefined
}

function FieldError({ id, message }: { id: string; message?: string | null }) {
  if (!message) return null
  return (
    <div id={id} className="mt-1.5 text-xs text-[#DC2626]">
      {message}
    </div>
  )
}

const logoBoxCls =
  "flex h-16 w-16 items-center justify-center overflow-hidden rounded-lg p-0 text-[20px] font-extrabold tracking-[0.5px] text-white"

export default function VendorDetail({ vendor }: VendorDetailProps) {
  const nav = useNavTrail(fallback)
  const initialContact = vendor.contactName ?? ""
  const initialEmail = vendor.email ?? ""
  const initialPhone = vendor.phone ?? ""

  const [name, setName] = useState(vendor.name)
  const [contactName, setContactName] = useState(initialContact)
  const [phone, setPhone] = useState(initialPhone)
  const [email, setEmail] = useState(initialEmail)
  const [address, setAddress] = useState(vendor.location ?? "")
  const [storeUrl, setStoreUrl] = useState(vendor.storeUrl ?? "")
  const [isActive, setIsActive] = useState(vendor.isActive)
  // Picked logo preview
  const [logoPreview, setLogoPreview] = useState("")
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const fileInputRef = useRef<HTMLInputElement>(null)

  const nameId = useId()
  const nameErrorId = useId()
  const contactId = useId()
  const contactErrorId = useId()
  const phoneId = useId()
  const phoneErrorId = useId()
  const emailId = useId()
  const emailErrorId = useId()
  const addressId = useId()
  const storeUrlId = useId()
  const storeUrlErrorId = useId()
  const addressErrorId = useId()
  const reachId = useId()
  const statusLabelId = useId()
  const statusHintId = useId()

  const { data: me } = useMe()
  const canWrite = canWriteCatalog(me?.role)
  const showCost = seesCost(me?.role)

  const updateVendor = useUpdateVendor()
  const removeVendor = useDeleteVendor()
  const uploadLogo = useUploadVendorLogo()
  const { data: logoDownload } = useVendorLogoDownloadUrl(vendor.id, vendor.logoObjectKey)
  const storedLogo = useObjectUrl(logoDownload?.downloadUrl)
  const logoDataUrl = logoPreview || storedLogo
  const itemsList = useListScreen(vendorItemsSchema, "/vendors/$id")
  const {
    data: vendorItems,
    isLoading: itemsLoading,
    isPlaceholderData: itemsStale,
    isError: itemsError,
  } = useVendorItems(vendor.id, {
    limit: itemsList.itemsPerPage,
    offset: itemsList.startIndex,
  })
  const items = vendorItems?.rows ?? []
  const itemsTotal = vendorItems?.total ?? 0
  usePageWithin(itemsList, vendorItems?.total)

  // Hydrates once, refetch keeps in-progress edits.

  const dirty =
    name !== vendor.name ||
    contactName !== initialContact ||
    phone !== initialPhone ||
    email !== initialEmail ||
    address !== (vendor.location ?? "") ||
    storeUrl !== (vendor.storeUrl ?? "") ||
    isActive !== vendor.isActive

  // Server message wins until input changes.
  const phoneError = fieldErrors.phone || (canWrite ? optionalPhoneError(phone) : null)
  const emailError = fieldErrors.email || (canWrite ? optionalEmailError(email) : null)
  const storeUrlError = fieldErrors.storeUrl || (canWrite ? typedStoreUrlError(storeUrl) : null)
  const reachError = fieldErrors.reach

  const logoBg = logoBackground(vendor.name)

  // Validate first, revert on failure.
  function handleLogoSelect(file: File | undefined) {
    if (!file) return
    try {
      validateAsset("vendorLogo", file)
    } catch (err) {
      toast.error(errorMessage(err, "Berkas logo vendor tidak valid."))
      return
    }
    const previous = logoPreview
    let failed = false
    const reader = new FileReader()
    reader.onload = () => {
      if (!failed && typeof reader.result === "string") setLogoPreview(reader.result)
    }
    reader.readAsDataURL(file)
    uploadLogo.mutate(
      { id: vendor.id, file },
      {
        onError: () => {
          failed = true
          setLogoPreview(previous)
        },
      },
    )
  }

  const handleCancel = () => {
    setName(vendor.name)
    setContactName(initialContact)
    setPhone(initialPhone)
    setEmail(initialEmail)
    setAddress(vendor.location ?? "")
    setStoreUrl(vendor.storeUrl ?? "")
    setIsActive(vendor.isActive)
    setFieldErrors({})
    setSubmitError(null)
  }

  const handleSubmit = async () => {
    setSubmitError(null)
    const errs: Record<string, string> = {}
    if (!name.trim()) errs.name = "Wajib diisi"
    if (phoneError) errs.phone = phoneError
    if (emailError) errs.email = emailError
    if (storeUrlError) errs.storeUrl = storeUrlError
    // Only active saves need reach.
    const reach = vendorReachError({ phone, email, storeUrl, location: address }, isActive)
    if (reach) errs.reach = reach
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs)
      return
    }
    try {
      // PUT clears absent fields.
      await updateVendor.mutateAsync({
        id: vendor.id,
        input: {
          name: name.trim(),
          contactName: contactName.trim(),
          phone: phone.trim(),
          email: email.trim(),
          storeUrl: storeUrl.trim(),
          location: address.trim(),
          isActive,
        },
      })
      setFieldErrors({})
    } catch (err) {
      const split = vendorFormErrors(err, "Gagal menyimpan perubahan")
      setFieldErrors(split.fields)
      setSubmitError(split.banner)
    }
  }

  const logoContent = logoDataUrl ? (
    <img src={logoDataUrl} alt="Logo vendor" className="h-full w-full object-cover" />
  ) : (
    vendorInitials(vendor.name)
  )

  return (
    <div className={ui.pageContent}>
      <div className="flex flex-col gap-3">
        <NavTrail current={`Vendor ${vendor.name}`} fallback={fallback} />

        <div className="flex flex-wrap items-center gap-5">
          <button
            type="button"
            onClick={nav.back}
            aria-label={`Kembali ke ${nav.previous.label}`}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-white shadow-[0px_1px_2px_rgba(0,0,0,0.05)] ${ui.focusRing}`}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#4A4455"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="19" y1="12" x2="5" y2="12" />
              <polyline points="12 19 5 12 12 5" />
            </svg>
          </button>
          <h1 className={ui.pageTitle}>Detail Vendor</h1>
          {canWrite && (
            <div className="ml-auto">
              <PermanentDelete
                noun="vendor"
                name={vendor.name}
                along="tautan produknya"
                deactivateHint="Untuk menonaktifkan, matikan Status Vendor di halaman ini, lalu Simpan."
                onDelete={async () => {
                  await removeVendor.mutateAsync(vendor.id)
                  nav.back()
                }}
              />
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-5">
        {/* Status wraps below on phones */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-4 rounded-lg bg-white px-4 py-5 sm:px-6">
          <div className="flex min-w-0 flex-[1_1_14rem] items-center gap-4 sm:gap-5">
            {canWrite ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(e) => {
                    handleLogoSelect(e.target.files?.[0])
                    e.target.value = ""
                  }}
                />
                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Klik untuk ganti logo"
                    aria-label="Ganti logo vendor"
                    className={`${logoBoxCls} ${ui.focusRing}`}
                    // Runtime colour, hashed per name
                    style={{ background: logoDataUrl ? "#FFFFFF" : logoBg }}
                  >
                    {logoContent}
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Ganti logo"
                    tabIndex={-1}
                    aria-hidden="true"
                    className="absolute -bottom-1 -right-1 flex h-[26px] w-[26px] items-center justify-center rounded-full border-2 border-white bg-white p-0 shadow-[0_2px_6px_rgba(0,0,0,0.15)]"
                  >
                    <span className="flex h-full w-full items-center justify-center rounded-full bg-[linear-gradient(135deg,var(--color-primary-700)_0%,var(--color-primary-600)_100%)]">
                      <svg
                        aria-hidden="true"
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="#FFFFFF"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                        <circle cx="12" cy="13" r="3.5" />
                      </svg>
                    </span>
                  </button>
                </div>
              </>
            ) : (
              <div
                className={`${logoBoxCls} shrink-0`}
                // Runtime colour, hashed per name
                style={{ background: logoDataUrl ? "#FFFFFF" : logoBg }}
              >
                {logoContent}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <h2
                title={vendor.name}
                className="m-0 line-clamp-3 break-words text-[18px] font-bold leading-6 tracking-[-0.4px] text-[#191C1E]"
              >
                {vendor.name}
              </h2>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-[13px] font-medium leading-[18px] text-[#4A4455]">
                  Vendor
                </span>
                <StoreLink kind="store" labeled url={vendor.storeUrl} />
              </span>
            </div>
          </div>
          <div
            className={`flex shrink-0 flex-col gap-0.5 rounded-[10px] border px-4 py-2.5 ${
              vendor.isActive ? "border-[#BBF7D0] bg-[#F0FDF4]" : "border-[#FECACA] bg-[#FEF2F2]"
            }`}
          >
            <span className="text-[9px] font-semibold uppercase leading-[11px] tracking-[1.4px] text-dark-500">
              Status
            </span>
            <span
              className={`text-[13px] font-extrabold leading-4 tracking-[0.2px] ${
                vendor.isActive ? "text-[#065F46]" : "text-[#991B1B]"
              }`}
            >
              {vendor.isActive ? "Aktif" : "Nonaktif"}
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-8 rounded-lg bg-white p-8">
          <div>
            <h3 className="m-0 text-[20px] font-bold leading-7 tracking-[-0.5px] text-[#191C1E]">
              Informasi Utama Vendor
            </h3>
            <p className="m-0 mt-1 text-sm font-normal leading-5 text-[#4A4455]">
              {canWrite ? "Kelola informasi vendor." : "Informasi vendor, hanya dapat dilihat."}
            </p>
          </div>

          <div className="flex flex-col gap-6">
            <div className={gridCls}>
              <div>
                <label htmlFor={nameId} className={labelCls}>
                  Nama Vendor{" "}
                  {canWrite && (
                    <span className="text-[#DC2626]" aria-hidden="true">
                      *
                    </span>
                  )}
                </label>
                <input
                  id={nameId}
                  type="text"
                  value={name}
                  required
                  readOnly={!canWrite}
                  aria-invalid={fieldErrors.name ? true : undefined}
                  aria-describedby={fieldErrors.name ? nameErrorId : undefined}
                  onChange={(e) => {
                    setName(e.target.value)
                    setFieldErrors((p) => ({ ...p, name: "" }))
                  }}
                  className={fieldCls(Boolean(fieldErrors.name))}
                />
                <FieldError id={nameErrorId} message={fieldErrors.name} />
              </div>
              <div>
                <label htmlFor={contactId} className={labelCls}>
                  Nama Narahubung {canWrite && <span className={optionalCls}>(Opsional)</span>}
                </label>
                <input
                  id={contactId}
                  type="text"
                  value={contactName}
                  maxLength={255}
                  placeholder={canWrite ? "Nama orang yang dihubungi" : "-"}
                  readOnly={!canWrite}
                  aria-invalid={fieldErrors.contactName ? true : undefined}
                  aria-describedby={fieldErrors.contactName ? contactErrorId : undefined}
                  onChange={(e) => {
                    setContactName(e.target.value)
                    setFieldErrors((p) => ({ ...p, contactName: "" }))
                  }}
                  className={fieldCls(Boolean(fieldErrors.contactName))}
                />
                <FieldError id={contactErrorId} message={fieldErrors.contactName} />
              </div>
            </div>

            <div className="flex flex-col gap-3">
              {canWrite && (
                <p
                  id={reachId}
                  aria-live="polite"
                  className={`m-0 text-xs leading-4 ${reachError ? "text-[#DC2626]" : "text-[#4A4455]"}`}
                >
                  {reachError || REACH_HINT}
                </p>
              )}
              <div className={gridCls}>
                <div>
                  <label htmlFor={phoneId} className={labelCls}>
                    Nomor Telepon
                  </label>
                  <input
                    id={phoneId}
                    type="tel"
                    inputMode="numeric"
                    value={phone}
                    placeholder={canWrite ? "081234567890" : "-"}
                    readOnly={!canWrite}
                    aria-invalid={phoneError || reachError ? true : undefined}
                    aria-describedby={describedBy(phoneError && phoneErrorId, canWrite && reachId)}
                    onChange={(e) => {
                      setPhone(digitsOnly(e.target.value))
                      setFieldErrors((p) => ({ ...p, phone: "", reach: "" }))
                    }}
                    className={fieldCls(Boolean(phoneError || reachError))}
                  />
                  <FieldError id={phoneErrorId} message={phoneError} />
                </div>
                <div>
                  <label htmlFor={emailId} className={labelCls}>
                    Email
                  </label>
                  <input
                    id={emailId}
                    type="email"
                    value={email}
                    placeholder={canWrite ? "contact@vendor.com" : "-"}
                    readOnly={!canWrite}
                    aria-invalid={emailError || reachError ? true : undefined}
                    aria-describedby={describedBy(emailError && emailErrorId, canWrite && reachId)}
                    onChange={(e) => {
                      setEmail(e.target.value)
                      setFieldErrors((p) => ({ ...p, email: "", reach: "" }))
                    }}
                    className={fieldCls(Boolean(emailError || reachError))}
                  />
                  <FieldError id={emailErrorId} message={emailError} />
                </div>
                <div>
                  <label htmlFor={storeUrlId} className={labelCls}>
                    Link Toko
                  </label>
                  <input
                    id={storeUrlId}
                    type="url"
                    value={storeUrl}
                    placeholder={canWrite ? "https://toko.com/nama-vendor" : "-"}
                    readOnly={!canWrite}
                    aria-invalid={storeUrlError || reachError ? true : undefined}
                    aria-describedby={describedBy(
                      storeUrlError && storeUrlErrorId,
                      canWrite && reachId,
                    )}
                    onChange={(e) => {
                      setStoreUrl(e.target.value)
                      setFieldErrors((p) => ({ ...p, storeUrl: "", reach: "" }))
                    }}
                    className={`${fieldCls(Boolean(storeUrlError || reachError))} font-sans`}
                  />
                  <FieldError id={storeUrlErrorId} message={storeUrlError} />
                </div>
              </div>
            </div>

            <div>
              <label htmlFor={addressId} className={labelCls}>
                Alamat
              </label>
              <textarea
                id={addressId}
                value={address}
                onChange={(e) => {
                  setAddress(e.target.value)
                  setFieldErrors((p) => ({ ...p, location: "", reach: "" }))
                }}
                rows={3}
                readOnly={!canWrite}
                placeholder={canWrite ? "Alamat lengkap kantor pusat atau operasional" : "-"}
                aria-invalid={fieldErrors.location || reachError ? true : undefined}
                aria-describedby={describedBy(
                  fieldErrors.location && addressErrorId,
                  canWrite && reachId,
                )}
                className={`${inputBase} h-auto min-h-24 resize-y rounded-md font-sans ${
                  fieldErrors.location || reachError ? "border-[#DC2626]" : "border-transparent"
                }`}
              />
              <FieldError id={addressErrorId} message={fieldErrors.location} />
            </div>
          </div>

          <div className="border-t border-[#ECEEF0] pt-6">
            <div className="flex items-center justify-between gap-6 rounded-md bg-[#F2F4F6] px-6 py-5">
              <div className="flex-1">
                <div id={statusLabelId} className="text-sm font-bold leading-5 text-[#191C1E]">
                  Status Vendor
                </div>
                <div
                  id={statusHintId}
                  className="mt-1 text-xs font-normal leading-4 text-[#4A4455]"
                >
                  Vendor nonaktif tidak dapat dipilih untuk quotation dan PO baru. Data yang sudah
                  ada tidak berubah.
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsActive((a) => !a)}
                role="switch"
                aria-checked={isActive}
                aria-labelledby={statusLabelId}
                aria-describedby={statusHintId}
                disabled={!canWrite}
                className={`relative h-8 w-14 shrink-0 cursor-pointer rounded-full transition-[background] duration-200 ease-[ease] motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-60 ${ui.focusRing} ${
                  isActive ? "bg-primary-700" : "bg-dark-300"
                }`}
              >
                <span
                  className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.15)] transition-[left] duration-200 ease-[ease] motion-reduce:transition-none ${
                    isActive ? "left-7" : "left-1"
                  }`}
                />
              </button>
            </div>
          </div>

          {submitError && (
            <div
              role="alert"
              className="rounded-md border-l-4 border-[#DC2626] bg-[#FEF2F2] px-4 py-3 text-[13px] text-[#7F1D1D]"
            >
              {submitError}
            </div>
          )}
        </div>
      </div>

      {canWrite && (
        <div className="flex justify-end gap-4">
          <button
            type="button"
            onClick={handleCancel}
            disabled={!dirty || updateVendor.isPending}
            className={`rounded-lg bg-transparent px-7 py-3 text-sm font-bold ${ui.focusRing} ${
              dirty && !updateVendor.isPending
                ? "cursor-pointer text-primary-700"
                : "cursor-default text-dark-300"
            }`}
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!dirty || updateVendor.isPending}
            className={`rounded-lg px-8 py-3 text-sm font-bold text-white ${ui.focusRing} ${
              dirty
                ? "bg-[linear-gradient(135deg,var(--color-primary-700)_0%,var(--color-primary-600)_100%)] shadow-[0px_10px_15px_-3px_rgba(99,14,212,0.2),0px_4px_6px_-4px_rgba(99,14,212,0.2)]"
                : "bg-dark-300 shadow-none"
            } ${
              dirty && !updateVendor.isPending ? "cursor-pointer" : "cursor-default"
            } ${updateVendor.isPending ? "opacity-70" : "opacity-100"}`}
          >
            {updateVendor.isPending ? "Menyimpan…" : "Simpan Perubahan"}
          </button>
        </div>
      )}

      <div className="flex flex-col gap-4">
        <h3 className="m-0 text-[20px] font-extrabold leading-7 tracking-[-0.5px] text-[#191C1E]">
          Daftar Produk Vendor
          {!itemsLoading && !itemsError && (
            <span className="ml-1 text-base font-semibold text-dark-500"> ({itemsTotal})</span>
          )}
        </h3>

        <div className={ui.tableWrap}>
          <table className="w-full min-w-[760px] border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <th className={`${ui.thCenter} w-[320px]`}>Nama Produk</th>
                <th className={`${ui.thCenter} w-[160px]`}>Kode IMPA</th>
                <th className={`${ui.thCenter} w-[160px]`}>SKU Vendor</th>
                {showCost && <th className={`${ui.thCenter} w-[180px]`}>Harga Beli</th>}
                <th className={`${ui.thCenter} w-[180px]`}>Link Produk</th>
              </tr>
            </thead>
            <tbody>
              {itemsLoading && <TableLoadingRow colSpan={showCost ? 5 : 4} />}
              {!itemsLoading && itemsError && (
                <TableEmptyRow colSpan={showCost ? 5 : 4}>
                  Gagal memuat produk vendor.
                </TableEmptyRow>
              )}
              {!itemsLoading && !itemsError && items.length === 0 && (
                <TableEmptyRow colSpan={showCost ? 5 : 4}>Belum ada produk vendor.</TableEmptyRow>
              )}
              {!itemsLoading &&
                items.map((item) => (
                  <tr key={item.itemId} className={ui.tr}>
                    <td className={`${ui.tdCenter} font-medium text-dark-900`}>
                      <EntityLink kind="product" id={item.itemId} tone="name">
                        {item.itemName}
                      </EntityLink>
                    </td>
                    <td className={ui.tdCenter}>{impaLabel(item.impaCode)}</td>
                    <td className={ui.tdCenter}>{item.vendorSku ?? "-"}</td>
                    {showCost && (
                      <td className={`${ui.tdCenter} font-extrabold text-primary-700`}>
                        {formatRupiah(item.costPrice, "-")}
                      </td>
                    )}
                    <td className={ui.tdCenter}>
                      <StoreLink url={item.productUrl} fallback="-" />
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>

          {!itemsError && (
            <Pagination
              totalItems={itemsTotal}
              startIndex={itemsList.startIndex}
              itemsPerPage={itemsList.itemsPerPage}
              currentPage={itemsList.currentPage}
              totalPages={itemsList.totalPagesOf(itemsTotal)}
              resourceLabel="Produk"
              onItemsPerPage={itemsList.setItemsPerPage}
              onPage={itemsList.setCurrentPage}
              isLoading={itemsLoading || itemsStale}
            />
          )}
        </div>
      </div>

      <VendorQuotations vendorId={vendor.id} />
    </div>
  )
}
