import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import MoneyInput from "@/components/shared/MoneyInput"
import { ItemPicker, UnitPicker } from "@/features/purchases/Pickers"
import { qtyShown, qtyTyped } from "@/features/purchases/purchaseInput"
import { todayInJakarta } from "@/lib/date-range"
import { focusInvalid } from "@/lib/focus-invalid"
import { formErrors } from "@/lib/form-errors"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import { useStockOpening } from "./hooks"
import {
  emptyOpeningStockForm,
  type OpeningStockForm,
  openingStockErrors,
  openingStockInput,
} from "./stockForms"

export type OpeningStockModalProps = { onClose: () => void }

type Field = keyof ReturnType<typeof openingStockErrors>

// Server keys to form fields.
const SERVER: Record<string, Field> = {
  itemId: "item",
  unitId: "unit",
  qty: "qty",
  unitCost: "unitCost",
  movementDate: "movementDate",
}

// Stok Awal, once per unit.
export default function OpeningStockModal({ onClose }: OpeningStockModalProps) {
  const [form, setForm] = useState<OpeningStockForm>(() => emptyOpeningStockForm(todayInJakarta()))
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [banner, setBanner] = useState<string | null>(null)
  const save = useStockOpening()
  const id = useId()

  function set(patch: Partial<OpeningStockForm>, cleared: Field[]) {
    setForm((f) => ({ ...f, ...patch }))
    setErrors((e) => {
      const next = { ...e }
      for (const k of cleared) delete next[k]
      return next
    })
  }

  async function submit() {
    const found = openingStockErrors(form)
    setErrors(found)
    setBanner(null)
    if (Object.keys(found).length > 0) return focusInvalid()
    try {
      await save.mutateAsync(openingStockInput(form))
      toast.success("Stok awal dicatat.")
      onClose()
    } catch (err) {
      const split = formErrors(err, Object.keys(SERVER), "Gagal mencatat stok awal.")
      const fields: Partial<Record<Field, string>> = {}
      for (const [k, msg] of Object.entries(split.fields)) fields[SERVER[k]] = msg
      setErrors(fields)
      setBanner(split.banner)
      if (Object.keys(fields).length > 0) focusInvalid()
    }
  }

  const error = (key: Field) =>
    errors[key] && (
      <p id={`${id}-${key}-error`} className={ui.fieldError}>
        {errors[key]}
      </p>
    )

  return (
    <Modal
      title="Stok Awal"
      onClose={() => !save.isPending && onClose()}
      footer={
        <>
          {banner && (
            <span role="alert" className="flex-1 text-[13px] text-error">
              {banner}
            </span>
          )}
          <div className="flex gap-4 max-sm:w-full max-sm:*:flex-1 max-sm:*:px-4">
            <button
              type="button"
              className={ui.modalCancel}
              onClick={onClose}
              disabled={save.isPending}
            >
              Batal
            </button>
            <button
              type="button"
              className={ui.modalSubmit}
              onClick={() => void submit()}
              disabled={save.isPending}
            >
              {save.isPending ? "Menyimpan..." : "Simpan"}
            </button>
          </div>
        </>
      }
    >
      <div className={ui.modalSection}>
        <p className="m-0 text-sm text-dark-600">
          Isi sekali untuk barang yang sudah ada sebelum pencatatan dimulai.
        </p>
      </div>
      <div className={ui.modalSection}>
        <div className={ui.field}>
          <label htmlFor={`${id}-item`} className={ui.fieldLabel}>
            Produk <span className="text-error">*</span>
          </label>
          <ItemPicker
            value={form.itemId ? { id: form.itemId, name: form.itemName } : null}
            onPick={(item) =>
              set(
                {
                  itemId: item?.id ?? null,
                  itemName: item?.name ?? "",
                  unitId: item?.defaultUnitId ?? form.unitId,
                },
                ["item", "unit"],
              )
            }
            inputId={`${id}-item`}
            invalid={!!errors.item}
            describedBy={errors.item ? `${id}-item-error` : undefined}
            className={`${ui.fieldInput} font-sans`}
          />
          {error("item")}
        </div>
      </div>
      <div className={`${ui.modalSection} ${ui.row2}`}>
        <div className={ui.field}>
          <label htmlFor={`${id}-unit`} className={ui.fieldLabel}>
            Satuan <span className="text-error">*</span>
          </label>
          <UnitPicker
            unitId={form.unitId}
            onPick={(u) => set({ unitId: u?.id ?? null }, ["unit"])}
            inputId={`${id}-unit`}
            invalid={!!errors.unit}
            describedBy={errors.unit ? `${id}-unit-error` : undefined}
            className={`${ui.fieldInput} font-sans`}
          />
          {error("unit")}
        </div>
        <div className={ui.field}>
          <label htmlFor={`${id}-qty`} className={ui.fieldLabel}>
            Jumlah <span className="text-error">*</span>
          </label>
          <input
            id={`${id}-qty`}
            className={`${ui.fieldInput} font-sans`}
            inputMode="decimal"
            value={qtyShown(form.qty)}
            onChange={(e) => set({ qty: qtyTyped(e.target.value) }, ["qty"])}
            aria-invalid={errors.qty ? true : undefined}
            aria-describedby={errors.qty ? `${id}-qty-error` : undefined}
          />
          {error("qty")}
        </div>
      </div>
      <div className={`${ui.modalSection} ${ui.row2}`}>
        <div className={ui.field}>
          <label htmlFor={`${id}-cost`} className={ui.fieldLabel}>
            Harga per Satuan <span className="text-error">*</span>
          </label>
          <div className={ui.prefixWrap}>
            <span className={ui.prefixLabel}>Rp</span>
            <MoneyInput
              id={`${id}-cost`}
              className={ui.prefixInput}
              placeholder="0"
              value={form.unitCost}
              onValueChange={(v) => set({ unitCost: v }, ["unitCost"])}
              aria-invalid={errors.unitCost ? true : undefined}
              aria-describedby={errors.unitCost ? `${id}-unitCost-error` : undefined}
            />
          </div>
          {error("unitCost")}
        </div>
        <div className={ui.field}>
          <label htmlFor={`${id}-date`} className={ui.fieldLabel}>
            Tanggal
          </label>
          <input
            id={`${id}-date`}
            type="date"
            className={`${ui.fieldInput} font-sans`}
            value={form.movementDate}
            onChange={(e) => set({ movementDate: e.target.value }, ["movementDate"])}
            aria-invalid={errors.movementDate ? true : undefined}
            aria-describedby={errors.movementDate ? `${id}-movementDate-error` : undefined}
          />
          {error("movementDate")}
        </div>
      </div>
    </Modal>
  )
}
