import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import { qtyShown, qtyTyped } from "@/features/purchases/helpers"
import { errorMessage } from "@/lib/errors"
import { toNum } from "@/lib/format"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import { useReturnToStock } from "../hooks"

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
  const amount = toNum(qty)
  const valid = amount > 0 && amount <= toNum(takenQty)

  async function submit() {
    setError(null)
    try {
      await save.mutateAsync({ poItemId, qty })
      toast.success(`${itemName} dikembalikan ke stok.`)
      onClose()
    } catch (err) {
      setError(errorMessage(err, "Gagal memindahkan ke stok."))
    }
  }

  return (
    <Modal
      title="Pindahkan ke Stok"
      onClose={onClose}
      footer={
        <>
          <button type="button" className={ui.modalCancel} onClick={onClose}>
            Batal
          </button>
          <button
            type="button"
            className={ui.modalSubmit}
            disabled={!valid || save.isPending}
            onClick={() => void submit()}
          >
            {save.isPending ? "Menyimpan..." : "Simpan"}
          </button>
        </>
      }
    >
      <div className={ui.modalSection}>
        <p className="m-0 text-[13px] leading-[1.5] text-[#4A4455]">
          {itemName} yang diambil dari stok kembali ke stok dengan biaya saat diambil.
        </p>
        <div className={ui.field}>
          <label htmlFor={id} className={ui.fieldLabel}>
            Jumlah ({unitCode})
          </label>
          <input
            id={id}
            inputMode="decimal"
            value={qtyShown(qty)}
            onChange={(e) => setQty(qtyTyped(e.target.value))}
            className={`${ui.fieldInput} font-sans`}
            aria-invalid={error ? true : undefined}
          />
          {error && (
            <p role="alert" className="m-0 text-[12px] text-error">
              {error}
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}
