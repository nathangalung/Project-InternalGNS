import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import { qtyShown, qtyTyped } from "@/features/purchases/purchaseInput"
import { focusInvalid } from "@/lib/focus-invalid"
import { formErrors } from "@/lib/form-errors"
import { formatNumber } from "@/lib/format"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import { useStockTake } from "./hooks"
import { takeDefault, takeError } from "./stockForms"

// Open PO line to fill.
export type TakeStockNeed = {
  poItemId: number
  itemName: string
  unitCode: string
  openQty: string
  stockQty: string
}

export type TakeStockModalProps = {
  need: TakeStockNeed
  onTaken?: () => void
  onClose: () => void
}

// Ambil dari Stok dialog.
export default function TakeStockModal({ need, onTaken, onClose }: TakeStockModalProps) {
  const [qty, setQty] = useState(() => takeDefault(need.openQty, need.stockQty))
  const [error, setError] = useState<string | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const take = useStockTake()
  const id = useId()

  async function submit() {
    const found = takeError(qty, need.openQty, need.stockQty)
    setError(found)
    setBanner(null)
    if (found) return focusInvalid()
    try {
      await take.mutateAsync({ poItemId: need.poItemId, qty })
      toast.success("Stok diambil untuk PO.")
      onTaken?.()
      onClose()
    } catch (err) {
      const split = formErrors(err, ["qty"] as const, "Gagal mengambil stok.")
      setError(split.fields.qty ?? null)
      setBanner(split.banner)
      if (split.fields.qty) focusInvalid()
    }
  }

  return (
    <Modal
      title="Ambil dari Stok"
      onClose={() => !take.isPending && onClose()}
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
              disabled={take.isPending}
            >
              Batal
            </button>
            <button
              type="button"
              className={ui.modalSubmit}
              onClick={() => void submit()}
              disabled={take.isPending}
            >
              {take.isPending ? "Menyimpan..." : "Ambil"}
            </button>
          </div>
        </>
      }
    >
      <div className={ui.modalSection}>
        <p className="m-0 text-sm text-dark-600">
          {need.itemName}. PO masih perlu {formatNumber(need.openQty)} {need.unitCode}, stok
          tersedia {formatNumber(need.stockQty)} {need.unitCode}. Biayanya dihitung dari harga
          rata-rata stok saat ini.
        </p>
      </div>
      <div className={ui.modalSection}>
        <div className={ui.field}>
          <label htmlFor={`${id}-qty`} className={ui.fieldLabel}>
            Jumlah ({need.unitCode}) <span className="text-error">*</span>
          </label>
          <input
            id={`${id}-qty`}
            className={`${ui.fieldInput} font-sans`}
            inputMode="decimal"
            value={qtyShown(qty)}
            onChange={(e) => {
              setQty(qtyTyped(e.target.value))
              setError(null)
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-qty-error` : undefined}
          />
          {error && (
            <p id={`${id}-qty-error`} className={ui.fieldError}>
              {error}
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}
