import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import { useReturnToStock } from "@/features/purchaseOrders/hooks"
import { qtyShown, qtyTyped } from "@/features/purchases/purchaseInput"
import { errorMessage } from "@/lib/errors"
import { focusInvalid } from "@/lib/focus-invalid"
import { formatNumber, toNum } from "@/lib/format"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"

type ReturnStockModalProps = {
  poItemId: number
  itemName: string
  unitCode: string
  // Net qty taken per line
  takenQty: string
  onClose: () => void
}

// Puts taken stock back.
export default function ReturnStockModal({
  poItemId,
  itemName,
  unitCode,
  takenQty,
  onClose,
}: ReturnStockModalProps) {
  const id = useId()
  const [qty, setQty] = useState(String(toNum(takenQty)))
  const [error, setError] = useState<string | null>(null)
  const save = useReturnToStock()

  async function submit() {
    const amount = toNum(qty)
    const max = toNum(takenQty)
    const found =
      amount <= 0
        ? "Jumlah harus lebih dari 0."
        : amount > max
          ? `Paling banyak ${formatNumber(max)} sesuai yang diambil dari stok.`
          : null
    setError(found)
    if (found) return focusInvalid()
    try {
      await save.mutateAsync({ poItemId, qty })
      toast.success(`${itemName} dikembalikan ke stok.`)
      onClose()
    } catch (err) {
      setError(errorMessage(err, "Gagal mengembalikan ke stok."))
    }
  }

  return (
    <Modal
      title="Kembalikan ke Stok"
      onClose={onClose}
      footer={
        <>
          <button type="button" className={ui.modalCancel} onClick={onClose}>
            Batal
          </button>
          <button
            type="button"
            className={ui.modalSubmit}
            disabled={save.isPending}
            onClick={() => void submit()}
          >
            {save.isPending ? "Menyimpan..." : "Kembalikan"}
          </button>
        </>
      }
    >
      <div className={ui.modalSection}>
        <p className="m-0 text-[13px] leading-[1.5] text-dark-600">
          {itemName} yang diambil dari stok kembali ke stok dengan biaya saat diambil.
        </p>
        <div className={ui.field}>
          <label htmlFor={id} className={ui.fieldLabel}>
            Jumlah ({unitCode}) <span className="text-error">*</span>
          </label>
          <input
            id={id}
            inputMode="decimal"
            value={qtyShown(qty)}
            onChange={(e) => {
              setQty(qtyTyped(e.target.value))
              setError(null)
            }}
            className={`${ui.fieldInput} font-sans`}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
          />
          {error && (
            <p id={`${id}-error`} role="alert" className="m-0 text-[13px] text-error">
              {error}
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}
