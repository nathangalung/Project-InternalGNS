import { useId, useState } from "react"
import EntityLink from "@/components/shared/EntityLink"
import FieldError from "@/components/shared/FieldError"
import FormActions from "@/components/shared/FormActions"
import LogoUpload from "@/components/shared/LogoUpload"
import NavTrail from "@/components/shared/NavTrail"
import Pagination from "@/components/shared/Pagination"
import PermanentDelete from "@/components/shared/PermanentDelete"
import RecordHeader from "@/components/shared/RecordHeader"
import SortHeader from "@/components/shared/SortHeader"
import StatusSwitch from "@/components/shared/StatusSwitch"
import StoreLink from "@/components/shared/StoreLink"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import UnsavedDialog from "@/components/shared/UnsavedDialog"
import { useMe } from "@/features/auth/hooks"
import * as vendorsApi from "@/features/vendors/api"
import {
  useDeleteVendor,
  useUpdateVendor,
  useUploadVendorLogo,
  useVendorItems,
  useVendorLogoDownloadUrl,
} from "@/features/vendors/hooks"
import { useNavTrail } from "@/hooks/useNavTrail"
import { useObjectUrl } from "@/hooks/useObjectUrl"
import { useRecordForm } from "@/hooks/useRecordForm"
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard"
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

function formOf(v: VendorRow) {
  return {
    name: v.name,
    contactName: v.contactName ?? "",
    phone: v.phone ?? "",
    email: v.email ?? "",
    address: v.location ?? "",
    storeUrl: v.storeUrl ?? "",
    isActive: v.isActive,
  }
}

const REACH_HINT = "Isi minimal 1: Nomor Telepon, Email, Link Toko atau Alamat."

// Joins the ids that apply.
function describedBy(...ids: (string | false | null | undefined)[]): string | undefined {
  return ids.filter(Boolean).join(" ") || undefined
}

export default function VendorDetail({ vendor }: VendorDetailProps) {
  const nav = useNavTrail(fallback)
  const { form, set, dirty, merged, restart } = useRecordForm(formOf(vendor))
  const { name, contactName, phone, email, address, storeUrl, isActive } = form
  const { blocker, release } = useUnsavedGuard(dirty)
  // Picked logo preview
  const [logoPreview, setLogoPreview] = useState("")
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})

  const fid = useId()
  const reachId = useId()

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
  const { sort } = itemsList
  const sorting = { sort, onSort: itemsList.setSort }
  // A hidden price sorts nothing
  const itemSort = sort?.key === "costPrice" && !showCost ? null : sort
  const {
    data: vendorItems,
    isLoading: itemsLoading,
    isPlaceholderData: itemsStale,
    isError: itemsError,
  } = useVendorItems(vendor.id, {
    limit: itemsList.itemsPerPage,
    offset: itemsList.startIndex,
    sortBy: itemSort?.key,
    sortDir: itemSort?.dir,
  })
  const items = vendorItems?.rows ?? []
  const itemsTotal = vendorItems?.total ?? 0
  usePageWithin(itemsList, vendorItems?.total)

  // Server message wins until input changes.
  const phoneError = fieldErrors.phone || (canWrite ? optionalPhoneError(phone) : null)
  const emailError = fieldErrors.email || (canWrite ? optionalEmailError(email) : null)
  const storeUrlError = fieldErrors.storeUrl || (canWrite ? typedStoreUrlError(storeUrl) : null)
  const reachError = fieldErrors.reach

  // Validate first, revert on failure.
  function handleLogoSelect(file: File) {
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
    restart(formOf(vendor))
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
      const f = merged(formOf(await vendorsApi.get(vendor.id)))
      // PUT clears absent fields.
      const saved = await updateVendor.mutateAsync({
        id: vendor.id,
        input: {
          name: f.name.trim(),
          contactName: f.contactName.trim(),
          phone: f.phone.trim(),
          email: f.email.trim(),
          storeUrl: f.storeUrl.trim(),
          location: f.address.trim(),
          isActive: f.isActive,
        },
      })
      restart(formOf(saved))
      setFieldErrors({})
    } catch (err) {
      const split = vendorFormErrors(err, "Gagal menyimpan perubahan")
      setFieldErrors(split.fields)
      setSubmitError(split.banner)
    }
  }

  const reader = canWrite ? "" : "read-only:bg-dark-50"
  const fieldCls = (invalid: unknown) =>
    `${ui.fieldInput} ${reader} ${invalid ? "border-error" : ""}`
  const columns = showCost ? 4 : 3

  return (
    <div className={ui.pageContent}>
      <NavTrail current={`Vendor ${vendor.name}`} fallback={fallback} />

      <RecordHeader
        name={vendor.name}
        isActive={vendor.isActive}
        media={
          <LogoUpload
            name={vendor.name}
            src={logoDataUrl}
            noun="vendor"
            canEdit={canWrite}
            onPick={handleLogoSelect}
          />
        }
        meta={<StoreLink kind="store" labeled url={vendor.storeUrl} />}
        action={
          canWrite && (
            <PermanentDelete
              noun="vendor"
              name={vendor.name}
              along="tautan produknya"
              deactivateHint="Untuk menonaktifkan, matikan Status Vendor di halaman ini, lalu Simpan."
              onDelete={async () => {
                await removeVendor.mutateAsync(vendor.id)
                release()
                nav.back()
              }}
            />
          )
        }
      />

      <section aria-labelledby={`${fid}-data`} className={`${ui.panel} flex flex-col gap-5`}>
        <div>
          <h2 id={`${fid}-data`} className={ui.sectionTitle}>
            Data Vendor
          </h2>
          {!canWrite && (
            <p className="m-0 mt-1 text-sm text-dark-600">Informasi vendor, hanya dapat dilihat.</p>
          )}
        </div>

        <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
          <div>
            <div className={ui.field}>
              <label htmlFor={`${fid}-name`} className={ui.fieldLabel}>
                Nama Vendor{" "}
                {canWrite && (
                  <span className="text-error" aria-hidden="true">
                    *
                  </span>
                )}
              </label>
              <input
                id={`${fid}-name`}
                type="text"
                value={name}
                required
                readOnly={!canWrite}
                aria-invalid={fieldErrors.name ? true : undefined}
                aria-describedby={fieldErrors.name ? `${fid}-name-error` : undefined}
                onChange={(e) => {
                  set({ name: e.target.value })
                  setFieldErrors((p) => ({ ...p, name: "" }))
                }}
                className={fieldCls(fieldErrors.name)}
              />
            </div>
            <FieldError id={`${fid}-name-error`} message={fieldErrors.name} />
          </div>
          <div>
            <div className={ui.field}>
              <label htmlFor={`${fid}-contact`} className={ui.fieldLabel}>
                Nama Narahubung{" "}
                {canWrite && <span className="font-normal text-dark-600">(Opsional)</span>}
              </label>
              <input
                id={`${fid}-contact`}
                type="text"
                value={contactName}
                maxLength={255}
                placeholder={canWrite ? "Nama orang yang dihubungi" : "-"}
                readOnly={!canWrite}
                aria-invalid={fieldErrors.contactName ? true : undefined}
                aria-describedby={fieldErrors.contactName ? `${fid}-contact-error` : undefined}
                onChange={(e) => {
                  set({ contactName: e.target.value })
                  setFieldErrors((p) => ({ ...p, contactName: "" }))
                }}
                className={fieldCls(fieldErrors.contactName)}
              />
            </div>
            <FieldError id={`${fid}-contact-error`} message={fieldErrors.contactName} />
          </div>

          {canWrite && (
            <p
              id={reachId}
              aria-live="polite"
              className={`m-0 text-[13px] sm:col-span-2 ${reachError ? "text-error" : "text-dark-600"}`}
            >
              {reachError || REACH_HINT}
            </p>
          )}
          <div>
            <div className={ui.field}>
              <label htmlFor={`${fid}-phone`} className={ui.fieldLabel}>
                Nomor Telepon
              </label>
              <input
                id={`${fid}-phone`}
                type="tel"
                inputMode="numeric"
                value={phone}
                placeholder={canWrite ? "081234567890" : "-"}
                readOnly={!canWrite}
                aria-invalid={phoneError || reachError ? true : undefined}
                aria-describedby={describedBy(
                  phoneError && `${fid}-phone-error`,
                  canWrite && reachId,
                )}
                onChange={(e) => {
                  set({ phone: digitsOnly(e.target.value) })
                  setFieldErrors((p) => ({ ...p, phone: "", reach: "" }))
                }}
                className={fieldCls(phoneError || reachError)}
              />
            </div>
            <FieldError id={`${fid}-phone-error`} message={phoneError} />
          </div>
          <div>
            <div className={ui.field}>
              <label htmlFor={`${fid}-email`} className={ui.fieldLabel}>
                Email
              </label>
              <input
                id={`${fid}-email`}
                type="email"
                value={email}
                placeholder={canWrite ? "contact@vendor.com" : "-"}
                readOnly={!canWrite}
                aria-invalid={emailError || reachError ? true : undefined}
                aria-describedby={describedBy(
                  emailError && `${fid}-email-error`,
                  canWrite && reachId,
                )}
                onChange={(e) => {
                  set({ email: e.target.value })
                  setFieldErrors((p) => ({ ...p, email: "", reach: "" }))
                }}
                className={fieldCls(emailError || reachError)}
              />
            </div>
            <FieldError id={`${fid}-email-error`} message={emailError} />
          </div>
          <div className="sm:col-span-2">
            <div className={ui.field}>
              <label htmlFor={`${fid}-store`} className={ui.fieldLabel}>
                Link Toko
              </label>
              <input
                id={`${fid}-store`}
                type="url"
                value={storeUrl}
                placeholder={canWrite ? "https://toko.com/nama-vendor" : "-"}
                readOnly={!canWrite}
                aria-invalid={storeUrlError || reachError ? true : undefined}
                aria-describedby={describedBy(
                  storeUrlError && `${fid}-store-error`,
                  canWrite && reachId,
                )}
                onChange={(e) => {
                  set({ storeUrl: e.target.value })
                  setFieldErrors((p) => ({ ...p, storeUrl: "", reach: "" }))
                }}
                className={fieldCls(storeUrlError || reachError)}
              />
            </div>
            <FieldError id={`${fid}-store-error`} message={storeUrlError} />
          </div>
          <div className="sm:col-span-2">
            <div className={ui.field}>
              <label htmlFor={`${fid}-address`} className={ui.fieldLabel}>
                Alamat
              </label>
              <textarea
                id={`${fid}-address`}
                value={address}
                onChange={(e) => {
                  set({ address: e.target.value })
                  setFieldErrors((p) => ({ ...p, location: "", reach: "" }))
                }}
                rows={3}
                readOnly={!canWrite}
                placeholder={canWrite ? "Alamat lengkap kantor pusat atau operasional" : "-"}
                aria-invalid={fieldErrors.location || reachError ? true : undefined}
                aria-describedby={describedBy(
                  fieldErrors.location && `${fid}-address-error`,
                  canWrite && reachId,
                )}
                className={`${fieldCls(fieldErrors.location || reachError)} resize-y font-sans`}
              />
            </div>
            <FieldError id={`${fid}-address-error`} message={fieldErrors.location} />
          </div>
        </div>

        <StatusSwitch
          label="Status Vendor"
          hint="Vendor nonaktif tidak dapat dipilih untuk quotation dan PO baru. Data yang sudah ada tidak berubah."
          on={isActive}
          onChange={(on) => set({ isActive: on })}
          disabled={!canWrite}
        />

        {submitError && (
          <div role="alert" className={ui.alert}>
            {submitError}
          </div>
        )}

        {canWrite && (
          <FormActions
            dirty={dirty}
            saving={updateVendor.isPending}
            onCancel={handleCancel}
            onSave={handleSubmit}
          />
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className={ui.sectionTitle}>Daftar Produk Vendor</h2>

        <div className={ui.tableWrap}>
          <table className="w-full min-w-[640px] border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <SortHeader label="Nama Produk" sortKey="name" className="w-[320px]" {...sorting} />
                <SortHeader
                  label="Kode IMPA"
                  sortKey="impaCode"
                  className="w-[160px]"
                  {...sorting}
                />
                {showCost && (
                  <SortHeader
                    label="Harga Beli"
                    sortKey="costPrice"
                    first="desc"
                    className="w-[180px]"
                    {...sorting}
                  />
                )}
                <th className={`${ui.th} w-[180px]`}>Link Produk</th>
              </tr>
            </thead>
            <tbody>
              {itemsLoading && <TableLoadingRow colSpan={columns} />}
              {!itemsLoading && itemsError && (
                <TableEmptyRow colSpan={columns}>Gagal memuat produk vendor.</TableEmptyRow>
              )}
              {!itemsLoading && !itemsError && items.length === 0 && (
                <TableEmptyRow colSpan={columns}>Belum ada produk vendor.</TableEmptyRow>
              )}
              {!itemsLoading &&
                items.map((item) => (
                  <tr key={item.itemId} className={ui.tr}>
                    <td className={`${ui.td} font-medium text-dark-900`}>
                      <EntityLink kind="product" id={item.itemId} tone="name">
                        {item.itemName}
                      </EntityLink>
                    </td>
                    <td className={ui.tdCenter}>{impaLabel(item.impaCode)}</td>
                    {showCost && (
                      <td className={`${ui.tdMoney} text-dark-900`}>
                        {formatRupiah(item.costPrice, "-")}
                      </td>
                    )}
                    <td className={ui.td}>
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
      </section>

      <VendorQuotations vendorId={vendor.id} />
      <UnsavedDialog blocker={blocker} />
    </div>
  )
}
