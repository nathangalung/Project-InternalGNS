import { useId, useState } from "react"
import EntityLink from "@/components/shared/EntityLink"
import NavTrail from "@/components/shared/NavTrail"
import StoreLink from "@/components/shared/StoreLink"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import UnsavedDialog from "@/components/shared/UnsavedDialog"
import { useMe } from "@/features/auth/hooks"
import AddVendorToItemModal from "@/features/items/AddVendorToItemModal"
import * as itemsApi from "@/features/items/api"
import {
  ITEM_FIELDS,
  ITEM_KIND_HINT,
  ITEM_KINDS,
  impaTakenHolder,
  vendorInitials,
} from "@/features/items/helpers"
import { useItemVendors, useUpdateItem } from "@/features/items/hooks"
import ImpaTakenText from "@/features/items/ImpaTakenText"
import ProductGallery from "@/features/items/ProductGallery"
import ProductPhoto from "@/features/items/ProductPhoto"
import ProductQuotations from "@/features/items/ProductQuotations"
import { useUnits } from "@/features/units/hooks"
import { typedUnit, UNKNOWN_UNIT } from "@/features/units/match"
import UnitCombobox from "@/features/units/UnitCombobox"
import { useNavTrail } from "@/hooks/useNavTrail"
import { useRecordForm } from "@/hooks/useRecordForm"
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard"
import { formErrors } from "@/lib/form-errors"
import { formatDate, formatRupiah } from "@/lib/format"
import { impaCodeError, normalizeImpa } from "@/lib/impa"
import { listCrumb } from "@/lib/nav-trail"
import { canWriteCatalog, seesCost } from "@/lib/rbac"
import { controlHeight, ui } from "@/lib/ui"
import type { ItemImpaHolder, ItemRow, ItemVendorRow } from "@/types/api"

type ProductDetailProps = {
  product: ItemRow
}

// Opened without a trail.
const fallback = [listCrumb("/products")]

const labelCls =
  "mb-2 block text-[10px] font-bold uppercase leading-[15px] tracking-[1px] text-[#4A4455]"

const inputBase = `${controlHeight} w-full rounded-md border-[1.5px] bg-[#F2F4F6] px-4 py-3 font-sans text-sm font-medium text-[#191C1E] outline-none transition-[border-color] duration-150 read-only:cursor-default ${ui.fieldFocus}`

const textareaCls = `min-h-24 w-full resize-y rounded-md border-[1.5px] border-transparent bg-[#F2F4F6] px-4 py-3 font-sans text-sm font-medium text-[#191C1E] outline-none transition-[border-color] duration-150 read-only:resize-none read-only:cursor-default ${ui.fieldFocus}`

export default function ProductDetail({ product }: ProductDetailProps) {
  const nav = useNavTrail(fallback)
  const { data: units } = useUnits()
  const { data: me } = useMe()
  const canWrite = canWriteCatalog(me?.role)
  const showCost = seesCost(me?.role)
  const vendorCols = 4 + Number(showCost) + Number(canWrite)
  const nameId = useId()
  const nameErrorId = useId()
  const impaId = useId()
  const impaErrorId = useId()
  const unitId = useId()
  const descriptionId = useId()
  const kindId = useId()
  const statusLabelId = useId()
  const statusHintId = useId()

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
          defaultUnitId: units?.find((u) => u.code === code)?.id,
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

  return (
    <>
      <div className={ui.pageContent}>
        <div className="flex flex-col gap-3">
          <NavTrail current={`Produk ${product.name}`} fallback={fallback} />

          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={nav.back}
              aria-label={`Kembali ke ${nav.previous.label}`}
              className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md bg-white shadow-sm ${ui.focusRing}`}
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
            <h1 className={ui.pageTitle}>Detail Produk</h1>
          </div>
        </div>

        <div className="flex flex-col gap-5">
          <div className="flex items-center gap-5 rounded-lg bg-white px-6 py-5 max-sm:flex-wrap max-sm:gap-4 max-sm:px-5">
            <ProductPhoto product={product} canWrite={canWrite}>
              <h2 className="break-words text-lg font-bold leading-6 tracking-[-0.4px] text-[#191C1E]">
                {product.name}
              </h2>
              <span className="text-[13px] font-bold leading-[18px] tracking-[0.3px] text-primary-700">
                {product.impaCode ? `IMPA ${product.impaCode}` : "Produk"}
              </span>
            </ProductPhoto>
            <div
              className={`flex flex-shrink-0 flex-col gap-0.5 rounded-[10px] border px-4 py-2.5 ${
                product.isActive ? "border-[#BBF7D0] bg-[#F0FDF4]" : "border-[#FECACA] bg-[#FEF2F2]"
              }`}
            >
              <span className="text-[9px] font-semibold uppercase leading-[11px] tracking-[1.4px] text-dark-500">
                Status
              </span>
              <span
                className={`text-[13px] font-extrabold leading-4 tracking-[0.2px] ${
                  product.isActive ? "text-[#065F46]" : "text-[#991B1B]"
                }`}
              >
                {product.isActive ? "Aktif" : "Nonaktif"}
              </span>
            </div>
          </div>

          <ProductGallery product={product} canWrite={canWrite} />

          <div className="flex flex-col gap-8 rounded-lg bg-white p-8 max-sm:p-5">
            <div>
              <h3 className="text-xl font-bold leading-7 tracking-[-0.5px] text-[#191C1E]">
                Informasi Utama Produk
              </h3>
              <p className="mt-1 text-sm font-normal leading-5 text-[#4A4455]">
                {canWrite
                  ? "Kelola informasi produk."
                  : "Peran Keuangan hanya dapat melihat data produk."}
              </p>
            </div>

            <div className="flex flex-col gap-6">
              <div>
                <label htmlFor={nameId} className={labelCls}>
                  Nama Produk {canWrite && <span className="text-[#DC2626]">*</span>}
                </label>
                <input
                  id={nameId}
                  type="text"
                  readOnly={!canWrite}
                  aria-invalid={fieldErrors.name ? true : undefined}
                  aria-describedby={fieldErrors.name ? nameErrorId : undefined}
                  value={name}
                  onChange={(e) => {
                    set({ name: e.target.value })
                    setFieldErrors((p) => ({ ...p, name: "" }))
                  }}
                  className={`${inputBase} ${
                    fieldErrors.name ? "border-[#DC2626]" : "border-transparent"
                  }`}
                />
                {fieldErrors.name && (
                  <div id={nameErrorId} className="mt-1.5 text-[12px] text-[#DC2626]">
                    {fieldErrors.name}
                  </div>
                )}
              </div>

              <div>
                <label htmlFor={impaId} className={labelCls}>
                  Kode IMPA
                </label>
                <input
                  id={impaId}
                  type="text"
                  readOnly={!canWrite}
                  inputMode="numeric"
                  aria-invalid={fieldErrors.impaCode ? true : undefined}
                  aria-describedby={fieldErrors.impaCode ? impaErrorId : undefined}
                  value={impa}
                  placeholder="Contoh: 330212"
                  onChange={(e) => {
                    set({ impa: e.target.value })
                    setFieldErrors((p) => ({ ...p, impaCode: "" }))
                    setImpaHolder(null)
                  }}
                  className={`${inputBase} ${
                    fieldErrors.impaCode ? "border-[#DC2626]" : "border-transparent"
                  }`}
                />
                {fieldErrors.impaCode && (
                  <div id={impaErrorId} className="mt-1.5 text-[12px] text-[#DC2626]">
                    {impaHolder ? (
                      <ImpaTakenText holder={impaHolder} linked />
                    ) : (
                      fieldErrors.impaCode
                    )}
                  </div>
                )}
              </div>

              <div>
                <label htmlFor={unitId} className={labelCls}>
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
                  aria-describedby={fieldErrors.defaultUnitId ? `${unitId}-error` : undefined}
                  inputId={unitId}
                  readOnly={!canWrite}
                  placeholder={canWrite ? "Ketik nama satuan..." : ""}
                  inputClassName={`${inputBase} border-transparent ${unitQuery ? "pr-9" : ""}`}
                  panelClassName="border-[rgba(204,195,216,0.4)] py-1"
                />
                {fieldErrors.defaultUnitId && (
                  <div id={`${unitId}-error`} className="mt-1.5 text-[12px] text-[#DC2626]">
                    {fieldErrors.defaultUnitId}
                  </div>
                )}
              </div>

              <div>
                <label htmlFor={kindId} className={labelCls}>
                  Jenis Produk
                </label>
                <select
                  id={kindId}
                  value={kind}
                  disabled={!canWrite}
                  onChange={(e) => set({ kind: e.target.value })}
                  aria-describedby={`${kindId}-hint`}
                  className={`${inputBase} border-transparent`}
                >
                  {ITEM_KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
                <p id={`${kindId}-hint`} className="mt-1 text-caption text-[#4A4455]">
                  {ITEM_KIND_HINT}
                </p>
                {fieldErrors.kind && (
                  <p className="mt-1 text-[12px] text-error">{fieldErrors.kind}</p>
                )}
              </div>

              <div>
                <label htmlFor={descriptionId} className={labelCls}>
                  Deskripsi
                </label>
                <textarea
                  id={descriptionId}
                  readOnly={!canWrite}
                  value={description}
                  onChange={(e) => set({ description: e.target.value })}
                  rows={3}
                  placeholder={canWrite ? "Deskripsi tambahan produk (opsional)" : ""}
                  className={textareaCls}
                />
              </div>
            </div>

            <div className="border-t border-[#ECEEF0] pt-6">
              <div className="flex items-center justify-between gap-6 rounded-md bg-[#F2F4F6] px-6 py-5 max-sm:gap-4 max-sm:px-4">
                <div className="min-w-0 flex-1">
                  <div id={statusLabelId} className="text-sm font-bold leading-5 text-[#191C1E]">
                    Status Produk
                  </div>
                  <div id={statusHintId} className="mt-1 text-caption font-normal text-[#4A4455]">
                    Produk nonaktif tidak muncul di pencarian produk saat menyusun quotation baru.
                    Produk tetap tercantum di Produk & Jasa dan pada quotation yang sudah ada.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => set({ isActive: !isActive })}
                  disabled={!canWrite}
                  role="switch"
                  aria-checked={isActive}
                  aria-labelledby={statusLabelId}
                  aria-describedby={statusHintId}
                  className={`relative h-8 w-14 flex-shrink-0 rounded-full transition-colors duration-200 motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-60 ${ui.focusRing} ${
                    isActive ? "bg-primary-700" : "bg-dark-300"
                  }`}
                >
                  <span
                    className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.15)] transition-[left] duration-200 motion-reduce:transition-none ${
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
          <div className="mt-2 flex justify-end gap-4 max-sm:flex-col-reverse max-sm:gap-2">
            <button
              type="button"
              onClick={handleCancel}
              disabled={!dirty || updateItem.isPending}
              className={`rounded-lg px-7 py-3 text-sm font-bold ${ui.focusRing} ${
                dirty && !updateItem.isPending
                  ? "cursor-pointer text-primary-700"
                  : "cursor-default text-[#CBD5E1]"
              }`}
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!dirty || updateItem.isPending}
              className={`rounded-lg px-8 py-3 text-sm font-bold text-white ${ui.focusRing} ${
                dirty
                  ? "bg-[linear-gradient(135deg,#630ED4_0%,#7C3AED_100%)] shadow-[0px_10px_15px_-3px_rgba(99,14,212,0.2),0px_4px_6px_-4px_rgba(99,14,212,0.2)]"
                  : "bg-[#CBD5E1]"
              } ${dirty && !updateItem.isPending ? "cursor-pointer" : "cursor-default"} ${
                updateItem.isPending ? "opacity-70" : "opacity-100"
              }`}
            >
              {updateItem.isPending ? "Menyimpan…" : "Simpan Perubahan"}
            </button>
          </div>
        )}

        <div className="mt-2 flex flex-col gap-6 rounded-lg bg-white p-8 max-sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <h3 className="text-xl font-extrabold leading-7 tracking-[-0.5px] text-[#191C1E]">
                Daftar Vendor Terkait
              </h3>
              <span className="inline-flex items-center rounded-full bg-[rgba(99,14,212,0.08)] px-2.5 py-[3px] text-[11px] font-bold tracking-[0.2px] text-primary-700">
                {(itemVendors ?? []).length}
              </span>
            </div>
            {canWrite && (
              <button
                type="button"
                className={`${ui.btnPrimary} w-[200px] max-sm:w-full`}
                onClick={() => setShowAddVendor(true)}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                Tambah Vendor
              </button>
            )}
          </div>

          <div className={ui.tableWrap}>
            <table className="w-full min-w-[860px] border-collapse">
              <thead>
                <tr className={ui.theadRow}>
                  <th className={`${ui.thCenter} w-[280px]`}>Nama Vendor</th>
                  <th className={`${ui.thCenter} w-[200px]`}>SKU Vendor</th>
                  {showCost && <th className={`${ui.thCenter} w-[180px]`}>Harga Beli</th>}
                  <th className={`${ui.thCenter} w-[200px]`}>Penawaran Terakhir</th>
                  <th className={`${ui.thCenter} w-[180px]`}>Link Produk</th>
                  {canWrite && <th className={`${ui.thCenter} w-[100px]`}>Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {vendorsLoading && <TableLoadingRow colSpan={vendorCols} />}
                {vendorsError && (
                  <TableEmptyRow colSpan={vendorCols}>Gagal memuat vendor produk.</TableEmptyRow>
                )}
                {!vendorsLoading && !vendorsError && (itemVendors ?? []).length === 0 && (
                  <TableEmptyRow colSpan={vendorCols}>
                    {canWrite
                      ? 'Belum ada vendor terkait. Klik "Tambah Vendor" untuk menambah.'
                      : "Belum ada vendor terkait."}
                  </TableEmptyRow>
                )}
                {!vendorsLoading &&
                  (itemVendors ?? []).map((v) => {
                    const initials = vendorInitials(v.vendorName)
                    const formattedPrice = formatRupiah(v.costPrice, "-")
                    const formattedDate = formatDate(v.lastQuotedAt) || "-"
                    return (
                      <tr key={v.vendorProductId} className={ui.tr}>
                        <td className={ui.td}>
                          <div className="flex items-center gap-3 pl-4">
                            <div
                              aria-hidden="true"
                              className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md bg-dark-100 text-[13px] font-bold text-primary-700"
                            >
                              {initials}
                            </div>
                            <span className="flex min-w-0 flex-col items-start gap-0.5">
                              <EntityLink
                                kind="vendor"
                                id={v.vendorId}
                                tone="name"
                                className="text-sm font-medium"
                              >
                                {v.vendorName}
                              </EntityLink>
                              <StoreLink kind="store" labeled url={v.vendorStoreUrl} />
                            </span>
                          </div>
                        </td>
                        <td className={`${ui.tdCenter} font-medium`}>{v.vendorSku ?? "-"}</td>
                        {showCost && (
                          <td className={`${ui.tdCenter} font-bold text-[#191C1E]`}>
                            {formattedPrice}
                            {v.priceExpired && (
                              <span className="block text-caption font-medium text-[#92400E]">
                                Harga lewat 6 bulan
                              </span>
                            )}
                          </td>
                        )}
                        <td className={`${ui.tdCenter} font-medium`}>{formattedDate}</td>
                        <td className={ui.tdCenter}>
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
                    )
                  })}
              </tbody>
            </table>
          </div>
        </div>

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
