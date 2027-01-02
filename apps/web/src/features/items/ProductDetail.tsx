import { Fragment, useId, useState } from "react"
import EntityLink from "@/components/shared/EntityLink"
import FieldError from "@/components/shared/FieldError"
import FormActions from "@/components/shared/FormActions"
import NavTrail from "@/components/shared/NavTrail"
import RecordHeader from "@/components/shared/RecordHeader"
import StatusSwitch from "@/components/shared/StatusSwitch"
import StoreLink from "@/components/shared/StoreLink"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import UnsavedDialog from "@/components/shared/UnsavedDialog"
import { useMe } from "@/features/auth/hooks"
import AddVendorToItemModal from "@/features/items/AddVendorToItemModal"
import * as itemsApi from "@/features/items/api"
import { useItems, useItemVendors, useUpdateItem } from "@/features/items/hooks"
import ImpaTakenText from "@/features/items/ImpaTakenText"
import { ITEM_FIELDS, impaTakenHolder } from "@/features/items/itemErrors"
import { ITEM_KIND_HINT, ITEM_KINDS } from "@/features/items/itemKinds"
import ProductGallery from "@/features/items/ProductGallery"
import ProductPhoto, { AddPhotoButton } from "@/features/items/ProductPhoto"
import ProductQuotations from "@/features/items/ProductQuotations"
import { useUnits } from "@/features/units/hooks"
import { typedUnit, UNKNOWN_UNIT } from "@/features/units/match"
import UnitCombobox from "@/features/units/UnitCombobox"
import { useRecordForm } from "@/hooks/useRecordForm"
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard"
import { formErrors } from "@/lib/form-errors"
import { formatDate, formatRupiah } from "@/lib/format"
import { impaCodeError, normalizeImpa } from "@/lib/impa"
import { listCrumb } from "@/lib/nav-trail"
import { INLINE_LOOKUP } from "@/lib/query-client"
import { canWriteCatalog, seesCost } from "@/lib/rbac"
import { ui } from "@/lib/ui"
import type { ItemImpaHolder, ItemRow, ItemVendorRow } from "@/types/api"

type ProductDetailProps = {
  product: ItemRow
}

// Opened without a trail.
const fallback = [listCrumb("/products")]

export default function ProductDetail({ product }: ProductDetailProps) {
  const { data: units } = useUnits()
  const { data: me } = useMe()
  const canWrite = canWriteCatalog(me?.role)
  const showCost = seesCost(me?.role)
  const vendorCols = 3 + Number(showCost) + Number(canWrite)
  const fid = useId()

  const formOf = (p: ItemRow) => ({
    name: p.name,
    impa: p.impaCode ?? "",
    // Units may still be loading
    unitCode: units?.find((u) => u.id === p.defaultUnitId)?.code ?? "",
    description: p.description ?? "",
    kind: p.kind,
    isActive: p.isActive,
  })
  const { form, set, dirty: edited, merged, restart } = useRecordForm(formOf(product))
  const { name, impa, unitCode, description, kind, isActive } = form
  // Null shows the picked code
  const [unitTyped, setUnitTyped] = useState<string | null>(null)
  const unitQuery = unitTyped ?? unitCode
  const dirty = edited || (unitCode === "" && unitQuery.trim() !== "")
  const { blocker } = useUnsavedGuard(dirty)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  // Product already holding the typed code
  const [impaHolder, setImpaHolder] = useState<ItemImpaHolder | null>(null)
  const [showAddVendor, setShowAddVendor] = useState(false)
  const [editingVendor, setEditingVendor] = useState<ItemVendorRow | null>(null)

  const updateItem = useUpdateItem()
  const {
    data: itemVendors,
    isLoading: vendorsLoading,
    isError: vendorsError,
  } = useItemVendors(product.id)

  // Same name, other units.
  const { data: sameName } = useItems(
    { q: product.name, isActive: true, limit: 200 },
    { ...INLINE_LOOKUP, enabled: !product.impaCode },
  )
  const siblings = (sameName?.rows ?? []).filter(
    (i) =>
      i.id !== product.id &&
      i.defaultUnitId &&
      i.defaultUnitId !== product.defaultUnitId &&
      i.name.toLowerCase() === product.name.toLowerCase(),
  )

  const handleCancel = () => {
    restart(formOf(product))
    setUnitTyped(null)
    setFieldErrors({})
    setSubmitError(null)
    setImpaHolder(null)
  }

  const handleSubmit = async () => {
    setSubmitError(null)
    setImpaHolder(null)
    const errs: Record<string, string> = {}
    if (!name.trim()) errs.name = "Nama produk wajib diisi."
    const impaError = impaCodeError(impa)
    if (impaError) errs.impaCode = impaError
    const unit = typedUnit(units ?? [], unitCode, unitQuery)
    if (unit === "unknown") errs.defaultUnitId = UNKNOWN_UNIT
    if (unit === "unknown" || Object.keys(errs).length > 0) {
      setFieldErrors(errs)
      return
    }
    try {
      const now = await itemsApi.get(product.id)
      const f = merged(formOf(now))
      const code = unitTyped !== null && unit ? unit.code : f.unitCode
      const saved = await updateItem.mutateAsync({
        id: product.id,
        input: {
          name: f.name.trim(),
          impaCode: normalizeImpa(f.impa) || undefined,
          // Unit list still loading
          defaultUnitId: units ? units.find((u) => u.code === code)?.id : now.defaultUnitId,
          description: f.description.trim() || undefined,
          kind: f.kind,
          isActive: f.isActive,
        },
      })
      // Server keeps the code out of name.
      restart(formOf(saved))
      setUnitTyped(null)
      setFieldErrors({})
    } catch (err) {
      const split = formErrors(err, ITEM_FIELDS, "Gagal menyimpan perubahan.")
      setFieldErrors((p) => ({ ...p, ...split.fields }))
      setSubmitError(split.banner)
      setImpaHolder(impaTakenHolder(err))
    }
  }

  const reader = canWrite ? "" : "read-only:bg-dark-50"
  const inputCls = `${ui.fieldInput} ${reader}`

  return (
    <>
      <div className={ui.pageContent}>
        <NavTrail current={`Produk ${product.name}`} fallback={fallback} />

        <RecordHeader
          name={product.name}
          isActive={product.isActive}
          media={<ProductPhoto product={product} />}
          action={canWrite && <AddPhotoButton productId={product.id} />}
        />

        <ProductGallery product={product} canWrite={canWrite} />

        <section aria-labelledby={`${fid}-data`} className={`${ui.panel} flex flex-col gap-5`}>
          <div>
            <h2 id={`${fid}-data`} className={ui.sectionTitle}>
              Data Produk
            </h2>
            {!canWrite && (
              <p className="m-0 mt-1 text-sm text-dark-600">
                Informasi produk, hanya dapat dilihat.
              </p>
            )}
          </div>

          <div className="grid gap-x-6 gap-y-5 sm:grid-cols-3">
            <div className="sm:col-span-3">
              <div className={ui.field}>
                <label htmlFor={`${fid}-name`} className={ui.fieldLabel}>
                  Nama Produk {canWrite && <span className="text-error">*</span>}
                </label>
                <input
                  id={`${fid}-name`}
                  type="text"
                  readOnly={!canWrite}
                  aria-invalid={fieldErrors.name ? true : undefined}
                  aria-describedby={fieldErrors.name ? `${fid}-name-error` : undefined}
                  value={name}
                  onChange={(e) => {
                    set({ name: e.target.value })
                    setFieldErrors((p) => ({ ...p, name: "" }))
                  }}
                  className={`${inputCls} ${fieldErrors.name ? "border-error" : ""}`}
                />
              </div>
              <FieldError id={`${fid}-name-error`} message={fieldErrors.name} />
              {siblings.length > 0 && (
                <p className="m-0 mt-1.5 text-[13px] text-dark-600">
                  Nama ini juga dipakai di satuan{" "}
                  {siblings.map((s, i) => (
                    <Fragment key={s.id}>
                      {i > 0 && ", "}
                      <EntityLink kind="product" id={s.id}>
                        {units?.find((u) => u.id === s.defaultUnitId)?.code ?? s.name}
                      </EntityLink>
                    </Fragment>
                  ))}
                  .
                </p>
              )}
            </div>

            <div>
              <div className={ui.field}>
                <label htmlFor={`${fid}-impa`} className={ui.fieldLabel}>
                  Kode IMPA
                </label>
                <input
                  id={`${fid}-impa`}
                  type="text"
                  readOnly={!canWrite}
                  inputMode="numeric"
                  aria-invalid={fieldErrors.impaCode ? true : undefined}
                  aria-describedby={fieldErrors.impaCode ? `${fid}-impa-error` : undefined}
                  value={impa}
                  placeholder={canWrite ? "Contoh: 330212" : "-"}
                  onChange={(e) => {
                    set({ impa: e.target.value })
                    setFieldErrors((p) => ({ ...p, impaCode: "" }))
                    setImpaHolder(null)
                  }}
                  className={`${inputCls} ${fieldErrors.impaCode ? "border-error" : ""}`}
                />
              </div>
              {fieldErrors.impaCode && (
                <div id={`${fid}-impa-error`} className="mt-1.5 text-[13px] text-error">
                  {impaHolder ? <ImpaTakenText holder={impaHolder} linked /> : fieldErrors.impaCode}
                </div>
              )}
            </div>

            <div>
              <div className={ui.field}>
                <label htmlFor={`${fid}-unit`} className={ui.fieldLabel}>
                  Satuan Default
                </label>
                <UnitCombobox
                  code={unitCode}
                  onCodeChange={(code) => set({ unitCode: code })}
                  query={unitQuery}
                  onQueryChange={(typed) => {
                    setUnitTyped(typed)
                    setFieldErrors((p) => ({ ...p, defaultUnitId: "" }))
                  }}
                  aria-invalid={fieldErrors.defaultUnitId ? true : undefined}
                  aria-describedby={fieldErrors.defaultUnitId ? `${fid}-unit-error` : undefined}
                  inputId={`${fid}-unit`}
                  readOnly={!canWrite}
                  placeholder={canWrite ? "Ketik nama satuan..." : ""}
                  inputClassName={`${inputCls} ${unitQuery ? "pr-9" : ""}`}
                  panelClassName="border-dark-200 py-1"
                />
              </div>
              <FieldError id={`${fid}-unit-error`} message={fieldErrors.defaultUnitId} />
            </div>

            <div>
              <div className={ui.field}>
                <label htmlFor={`${fid}-kind`} className={ui.fieldLabel}>
                  Jenis Produk
                </label>
                <select
                  id={`${fid}-kind`}
                  value={kind}
                  disabled={!canWrite}
                  onChange={(e) => set({ kind: e.target.value })}
                  aria-describedby={`${fid}-kind-hint`}
                  className={`${ui.fieldInput} ${ui.disabledField}`}
                >
                  {ITEM_KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </div>
              <FieldError id={`${fid}-kind-error`} message={fieldErrors.kind} />
            </div>

            <p
              id={`${fid}-kind-hint`}
              className="m-0 -mt-3 text-[13px] leading-5 text-dark-600 sm:col-span-3"
            >
              {ITEM_KIND_HINT}
            </p>

            <div className={`${ui.field} sm:col-span-3`}>
              <label htmlFor={`${fid}-description`} className={ui.fieldLabel}>
                Deskripsi
              </label>
              <textarea
                id={`${fid}-description`}
                readOnly={!canWrite}
                value={description}
                onChange={(e) => set({ description: e.target.value })}
                rows={3}
                placeholder={canWrite ? "Deskripsi tambahan produk (opsional)" : ""}
                className={`${inputCls} resize-y font-sans`}
              />
            </div>
          </div>

          <StatusSwitch
            label="Status Produk"
            hint="Produk nonaktif tidak muncul di pencarian produk saat menyusun quotation baru. Quotation yang sudah ada tidak berubah."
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
              saving={updateItem.isPending}
              onCancel={handleCancel}
              onSave={handleSubmit}
            />
          )}
        </section>

        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className={ui.sectionTitle}>Daftar Vendor Terkait</h2>
            {canWrite && (
              <button
                type="button"
                className={ui.btnOutline}
                onClick={() => setShowAddVendor(true)}
              >
                Tambah Vendor
              </button>
            )}
          </div>

          <div className={ui.tableWrap}>
            <table className="w-full min-w-[720px] border-collapse">
              <thead>
                <tr className={ui.theadRow}>
                  <th className={`${ui.th} w-[280px]`}>Nama Vendor</th>
                  {showCost && <th className={`${ui.th} w-[180px]`}>Harga Beli</th>}
                  <th className={`${ui.th} w-[200px]`}>Tanggal Harga Beli</th>
                  <th className={`${ui.th} w-[180px]`}>Link Produk</th>
                  {canWrite && <th className={`${ui.th} w-[100px]`}>Ubah</th>}
                </tr>
              </thead>
              <tbody>
                {vendorsLoading && <TableLoadingRow colSpan={vendorCols} />}
                {vendorsError && (
                  <TableEmptyRow colSpan={vendorCols}>Gagal memuat vendor produk.</TableEmptyRow>
                )}
                {!vendorsLoading && !vendorsError && (itemVendors ?? []).length === 0 && (
                  <TableEmptyRow colSpan={vendorCols}>Belum ada vendor terkait.</TableEmptyRow>
                )}
                {!vendorsLoading &&
                  (itemVendors ?? []).map((v) => (
                    <tr key={v.vendorProductId} className={ui.tr}>
                      <td className={ui.td}>
                        <span className="flex min-w-0 flex-col items-start gap-0.5">
                          <EntityLink
                            kind="vendor"
                            id={v.vendorId}
                            tone="name"
                            className="font-medium"
                          >
                            {v.vendorName}
                          </EntityLink>
                          <StoreLink kind="store" labeled url={v.vendorStoreUrl} />
                        </span>
                      </td>
                      {showCost && (
                        <td className={`${ui.tdMoney} text-dark-900`}>
                          {formatRupiah(v.costPrice, "-")}
                          {v.priceExpired && (
                            <span className="block text-[13px] text-accent-800">
                              Harga lewat 6 bulan
                            </span>
                          )}
                        </td>
                      )}
                      <td className={`${ui.tdCenter} whitespace-nowrap`}>
                        {formatDate(v.lastQuotedAt) || "-"}
                      </td>
                      <td className={ui.td}>
                        <StoreLink url={v.productUrl} fallback="-" />
                      </td>
                      {canWrite && (
                        <td className={ui.tdCenter}>
                          <button
                            type="button"
                            className={`rounded-sm text-sm font-semibold text-primary-700 hover:underline ${ui.focusRing}`}
                            aria-label={`Ubah vendor ${v.vendorName}`}
                            onClick={() => setEditingVendor(v)}
                          >
                            Ubah
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>

        <ProductQuotations itemId={product.id} />
      </div>

      <AddVendorToItemModal
        key={editingVendor?.vendorProductId ?? "new"}
        open={canWrite && (showAddVendor || editingVendor !== null)}
        itemId={product.id}
        unitCode={units?.find((u) => u.id === product.defaultUnitId)?.code ?? ""}
        edit={editingVendor ?? undefined}
        onOpenChange={(open) => {
          setShowAddVendor(open)
          if (!open) setEditingVendor(null)
        }}
      />
      <UnsavedDialog blocker={blocker} />
    </>
  )
}
