import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import MoneyInput from "@/components/shared/MoneyInput"
import { qtyShown, qtyTyped } from "@/features/purchases/helpers"
import { isVersionConflict } from "@/lib/errors"
import { formErrors } from "@/lib/form-errors"
import { formatNumber } from "@/lib/format"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import type { StockBalance } from "@/types/api"
import * as stockApi from "./api"
import { type AdjustForm, adjustErrors, adjustInput, needsUnitCost } from "./helpers"
import { useStockAdjust } from "./hooks"

export type AdjustModalProps = {
  balance: StockBalance
  onClose: () => void
}

type Field = keyof AdjustForm

const FIELDS: readonly Field[] = ["countedQty", "reason", "unitCost"]

const STALE =
  "Stok ini baru saja berubah. Stok tercatat sudah diperbarui. Periksa lalu simpan lagi."
const STALE_OFFLINE =
  "Stok ini baru saja berubah. Tutup lalu buka lagi untuk melihat jumlah terbaru."

// Physical count with its reason.
export default function AdjustModal({ balance, onClose }: AdjustModalProps) {
  const [b, setBalance] = useState(balance)
  const [form, setForm] = useState<AdjustForm>({ countedQty: "", reason: "", unitCost: "" })
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [banner, setBanner] = useState<string | null>(null)
  const save = useStockAdjust()
  const id = useId()
  const withCost = needsUnitCost(b.qty, form.countedQty)

  function set(key: Field, value: string) {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors((e) => ({ ...e, [key]: undefined }))
  }

  async function submit() {
    const found = adjustErrors(b, form)
    setErrors(found)
    setBanner(null)
    if (Object.keys(found).length > 0) return
    try {
      await save.mutateAsync(adjustInput(b, form))
      toast.success("Stok disesuaikan.")
      onClose()
    } catch (err) {
      if (isVersionConflict(err)) {
        // Count against the fresh balance
        try {
          setBalance(await stockApi.balance(b.itemId, b.unitId))
          setBanner(STALE)
        } catch {
          setBanner(STALE_OFFLINE)
        }
        return
      }
      const split = formErrors(err, FIELDS, "Gagal menyesuaikan stok.")
      setErrors(split.fields)
      setBanner(split.banner)
    }
  }

  const describe = (key: Field) => (errors[key] ? `${id}-${key}-error` : undefined)
  const error = (key: Field) =>
    errors[key] && (
      <p id={`${id}-${key}-error`} className={ui.fieldError}>
        {errors[key]}
      </p>
    )

  return (
    <Modal
      title="Sesuaikan Stok"
      onClose={() => !save.isPending && onClose()}
      footer={
        <>
          {banner && (
            <span role="alert" className="flex-1 text-[12px] text-error">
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
        <p className="m-0 text-sm text-[#4A4455]">
          {b.itemName} ({b.unitCode}). Stok tercatat: {formatNumber(b.qty)} {b.unitCode}.
        </p>
      </div>
      <div className={`${ui.modalSection} ${ui.row2}`}>
        <div className={ui.field}>
          <label htmlFor={`${id}-counted`} className={ui.fieldLabel}>
            Jumlah Fisik <span className="text-primary-700">*</span>
          </label>
          <input
            id={`${id}-counted`}
            className={`${ui.fieldInput} font-sans`}
            inputMode="decimal"
            value={qtyShown(form.countedQty)}
            onChange={(e) => set("countedQty", qtyTyped(e.target.value))}
            aria-invalid={errors.countedQty ? true : undefined}
            aria-describedby={describe("countedQty")}
          />
          {error("countedQty")}
        </div>
        {withCost && (
          <div className={ui.field}>
            <label htmlFor={`${id}-cost`} className={ui.fieldLabel}>
              Harga per Satuan <span className="text-primary-700">*</span>
            </label>
            <div className={ui.prefixWrap}>
              <span className={ui.prefixLabel}>Rp</span>
              <MoneyInput
                id={`${id}-cost`}
                className={ui.prefixInput}
                placeholder="0"
                value={form.unitCost}
                onValueChange={(v) => set("unitCost", v)}
                aria-invalid={errors.unitCost ? true : undefined}
                aria-describedby={describe("unitCost")}
              />
            </div>
            {error("unitCost")}
          </div>
        )}
      </div>
      <div className={ui.modalSection}>
        <div className={ui.field}>
          <label htmlFor={`${id}-reason`} className={ui.fieldLabel}>
            Alasan <span className="text-primary-700">*</span>
          </label>
          <textarea
            id={`${id}-reason`}
            className={`${ui.fieldInput} min-h-20 font-sans`}
            maxLength={500}
            placeholder="Contoh: Rusak saat penyimpanan"
            value={form.reason}
            onChange={(e) => set("reason", e.target.value)}
            aria-invalid={errors.reason ? true : undefined}
            aria-describedby={describe("reason")}
          />
          {error("reason")}
        </div>
      </div>
    </Modal>
  )
}
