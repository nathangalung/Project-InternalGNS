import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import StatusSwitch from "@/components/shared/StatusSwitch"
import { useCreateItem, useRenameItem } from "@/features/items/hooks"
import ImpaTakenText from "@/features/items/ImpaTakenText"
import { ITEM_FIELDS, type ItemField, impaTakenHolder } from "@/features/items/itemErrors"
import { ITEM_KIND_HINT, ITEM_KINDS, type ItemKind } from "@/features/items/itemKinds"
import type { CatalogItem } from "@/features/items/ProductAdd/productAddForm"
import { useUnits } from "@/features/units/hooks"
import { typedUnit, UNKNOWN_UNIT } from "@/features/units/match"
import UnitCombobox from "@/features/units/UnitCombobox"
import { errorMessage } from "@/lib/errors"
import { formErrors } from "@/lib/form-errors"
import { impaCodeError, normalizeImpa } from "@/lib/impa"
import { ui } from "@/lib/ui"
import type { ItemImpaHolder } from "@/types/api"

type CreatedProduct = {
  id: number
  name: string
  impaCode: string
  unit: string
  isActive: boolean
}

type ProductCreateModalProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess?: (data: CreatedProduct) => void
  // Picks the holder of a taken code
  onPickExisting?: (item: CatalogItem) => void
  // Catalog writers may rename that product
  renames?: boolean
  // Starting name and code
  initial?: { name: string; impaCode: string }
}

export default function ProductCreateModal({
  open,
  onOpenChange,
  onSuccess,
  onPickExisting,
  renames = false,
  initial,
}: ProductCreateModalProps) {
  const [name, setName] = useState(initial?.name ?? "")
  const [impaCode, setImpaCode] = useState(initial?.impaCode ?? "")
  const [unit, setUnit] = useState("")
  const [unitQuery, setUnitQuery] = useState("")
  const [isActive, setIsActive] = useState(true)
  const [kind, setKind] = useState<ItemKind>("goods")
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ItemField, string>>>({})
  // Product already holding the typed code
  const [holder, setHolder] = useState<ItemImpaHolder | null>(null)
  const [renameError, setRenameError] = useState<string | null>(null)

  const { data: units } = useUnits()
  const createItem = useCreateItem()
  const renameItem = useRenameItem()
  const nameId = useId()
  const nameErrorId = useId()
  const impaId = useId()
  const impaErrorId = useId()
  const unitId = useId()
  const kindId = useId()

  if (!open) return null

  const isValid = name.trim().length > 0
  const busy = createItem.isPending || renameItem.isPending

  async function handleSubmit() {
    if (!isValid) return
    setSubmitError(null)
    setFieldErrors({})
    setHolder(null)
    setRenameError(null)
    const impaError = impaCodeError(impaCode)
    const typed = typedUnit(units ?? [], unit, unitQuery)
    if (impaError || typed === "unknown") {
      setFieldErrors({
        impaCode: impaError ?? undefined,
        defaultUnitId: typed === "unknown" ? UNKNOWN_UNIT : undefined,
      })
      return
    }
    try {
      const created = await createItem.mutateAsync({
        name: name.trim(),
        impaCode: normalizeImpa(impaCode) || undefined,
        defaultUnitId: typed?.id,
        isActive,
        kind,
      })
      // Server keeps the code out of name.
      onSuccess?.({
        id: created.id,
        name: created.name,
        impaCode: created.impaCode ?? "",
        unit: typed?.code ?? "",
        isActive,
      })
      reset()
      onOpenChange(false)
    } catch (err) {
      const split = formErrors(err, ITEM_FIELDS, "Gagal menyimpan produk.")
      setFieldErrors(split.fields)
      setSubmitError(split.banner)
      setHolder(impaTakenHolder(err))
    }
  }

  // Offer the existing product instead.
  function pickExisting(item: CatalogItem) {
    onPickExisting?.(item)
    reset()
    onOpenChange(false)
  }

  function pickHolder(h: ItemImpaHolder) {
    pickExisting({ id: h.id, impaCode: h.impaCode, name: h.name, defaultUnitId: h.defaultUnitId })
  }

  // Give the holder the typed name.
  async function renameHolder(h: ItemImpaHolder) {
    setRenameError(null)
    try {
      const renamed = await renameItem.mutateAsync({ id: h.id, name: name.trim() })
      pickExisting({
        id: renamed.id,
        impaCode: renamed.impaCode ?? h.impaCode,
        name: renamed.name,
        defaultUnitId: renamed.defaultUnitId,
      })
    } catch (err) {
      setRenameError(errorMessage(err, "Gagal mengganti nama produk."))
    }
  }

  function handleCancel() {
    reset()
    onOpenChange(false)
  }

  function reset() {
    setName("")
    setImpaCode("")
    setUnit("")
    setUnitQuery("")
    setIsActive(true)
    setKind("goods")
    setSubmitError(null)
    setFieldErrors({})
    setHolder(null)
    setRenameError(null)
  }

  return (
    <Modal
      title="Tambah Produk Baru"
      onClose={handleCancel}
      footer={
        <>
          {submitError && (
            <span role="alert" className="flex-1 text-[13px] text-error">
              {submitError}
            </span>
          )}
          <div className="flex gap-4 max-sm:w-full max-sm:*:flex-1 max-sm:*:px-4">
            <button type="button" className={ui.modalCancel} onClick={handleCancel} disabled={busy}>
              Batal
            </button>
            <button
              type="button"
              className={ui.modalSubmit}
              onClick={handleSubmit}
              disabled={!isValid || busy}
            >
              {createItem.isPending ? "Menyimpan..." : "Tambahkan"}
            </button>
          </div>
        </>
      }
    >
      <div className={ui.modalSection}>
        <div className={ui.field}>
          <label htmlFor={nameId} className={ui.fieldLabel}>
            Nama Produk <span className="text-error">*</span>
          </label>
          <input
            id={nameId}
            className={`${ui.fieldInput} font-sans ${fieldErrors.name ? "border-error" : ""}`}
            type="text"
            placeholder="Masukkan nama produk..."
            aria-invalid={fieldErrors.name ? true : undefined}
            aria-describedby={fieldErrors.name ? nameErrorId : undefined}
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setFieldErrors((p) => ({ ...p, name: undefined }))
            }}
          />
          {fieldErrors.name && (
            <p id={nameErrorId} className="text-[13px] text-error">
              {fieldErrors.name}
            </p>
          )}
        </div>

        <div className={ui.field}>
          <label htmlFor={impaId} className={ui.fieldLabel}>
            Kode IMPA
          </label>
          <input
            id={impaId}
            className={`${ui.fieldInput} font-sans ${fieldErrors.impaCode ? "border-error" : ""}`}
            type="text"
            inputMode="numeric"
            placeholder="Contoh: 330212. Kosongkan bila tidak ada"
            aria-invalid={fieldErrors.impaCode ? true : undefined}
            aria-describedby={fieldErrors.impaCode ? impaErrorId : undefined}
            value={impaCode}
            onChange={(e) => {
              setImpaCode(e.target.value)
              setFieldErrors((p) => ({ ...p, impaCode: undefined }))
              setHolder(null)
              setRenameError(null)
            }}
          />
          {holder ? (
            <div id={impaErrorId} className="flex flex-col gap-2 text-[13px]">
              <p className="m-0 text-error">
                <ImpaTakenText holder={holder} linked={!onPickExisting} />
              </p>
              {onPickExisting && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={ui.btnOutline}
                    onClick={() => pickHolder(holder)}
                    disabled={busy}
                  >
                    Pakai Produk Ini
                  </button>
                  {renames && (
                    <button
                      type="button"
                      className={`${ui.btnOutline} max-w-full`}
                      onClick={() => void renameHolder(holder)}
                      disabled={busy || !isValid}
                    >
                      <span className="truncate">Ganti Nama Jadi “{name.trim()}”</span>
                    </button>
                  )}
                </div>
              )}
              {renameError && (
                <p role="alert" className="m-0 text-error">
                  {renameError}
                </p>
              )}
            </div>
          ) : (
            fieldErrors.impaCode && (
              <p id={impaErrorId} className="text-[13px] text-error">
                {fieldErrors.impaCode}
              </p>
            )
          )}
        </div>

        <div className={ui.field}>
          <label htmlFor={unitId} className={ui.fieldLabel}>
            Satuan Default
          </label>
          <UnitCombobox
            code={unit}
            onCodeChange={setUnit}
            query={unitQuery}
            onQueryChange={(typed) => {
              setUnitQuery(typed)
              setFieldErrors((p) => ({ ...p, defaultUnitId: undefined }))
            }}
            inputId={unitId}
            aria-invalid={fieldErrors.defaultUnitId ? true : undefined}
            aria-describedby={fieldErrors.defaultUnitId ? `${unitId}-error` : undefined}
            placeholder="Ketik nama satuan..."
            inputClassName={`${ui.fieldInput} font-sans ${unitQuery ? "pr-9" : ""}`}
          />
          {fieldErrors.defaultUnitId && (
            <p id={`${unitId}-error`} className="text-[13px] text-error">
              {fieldErrors.defaultUnitId}
            </p>
          )}
        </div>

        <div className={ui.field}>
          <label htmlFor={kindId} className={ui.fieldLabel}>
            Jenis Produk
          </label>
          <select
            id={kindId}
            value={kind}
            onChange={(e) => setKind(e.target.value as ItemKind)}
            aria-describedby={`${kindId}-hint`}
            className={`${ui.fieldInput} font-sans`}
          >
            {ITEM_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
          <p id={`${kindId}-hint`} className="text-[13px] text-dark-600">
            {ITEM_KIND_HINT}
          </p>
          {fieldErrors.kind && <p className="text-[13px] text-error">{fieldErrors.kind}</p>}
        </div>

        <StatusSwitch label="Status Produk" on={isActive} onChange={setIsActive} />
      </div>
    </Modal>
  )
}
