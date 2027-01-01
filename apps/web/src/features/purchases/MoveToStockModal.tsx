import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import { isVersionConflict } from "@/lib/errors"
import { focusInvalid } from "@/lib/focus-invalid"
import { formErrors } from "@/lib/form-errors"
import { formatNumber } from "@/lib/format"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import type { PurchaseStatus } from "@/types/api"
import { useMoveToStock } from "./hooks"
import { qtyFromStored, qtyShown, qtyTyped } from "./purchaseInput"
import { isOpenPurchase, movedText, moveError } from "./purchaseStatus"

// Allocated line on a purchase.
export type MoveToStockLine = {
  id: number
  itemName: string
  unitCode: string
  // Allocated to the PO
  qty: string
}

export type MoveToStockModalProps = {
  purchaseId: number
  rowVersion: number
  status: PurchaseStatus
  line: MoveToStockLine
  onClose: () => void
}

// Pindahkan ke Stok dialog.
export default function MoveToStockModal({
  purchaseId,
  rowVersion,
  status,
  line,
  onClose,
}: MoveToStockModalProps) {
  // A repeat stays refused.
  const [opened] = useState(rowVersion)
  const [qty, setQty] = useState(() => qtyFromStored(line.qty))
  const [error, setError] = useState<string | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const move = useMoveToStock()
  const id = useId()

  async function submit() {
    const found = moveError(qty, line.qty)
    setError(found)
    setBanner(null)
    if (found) return focusInvalid()
    try {
      await move.mutateAsync({ id: purchaseId, lineId: line.id, qty, rowVersion: opened })
      toast.success(movedText(status))
      onClose()
    } catch (err) {
      if (isVersionConflict(err)) {
        setBanner("Pembelian ini sudah berubah. Tutup jendela ini, periksa datanya, lalu ulangi.")
        return
      }
      const split = formErrors(err, ["qty"] as const, "Gagal memindahkan ke stok.")
      setError(split.fields.qty ?? null)
      setBanner(split.banner)
    }
  }

  return (
    <Modal
      title="Pindahkan ke Stok"
      onClose={() => !move.isPending && onClose()}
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
              disabled={move.isPending}
            >
              Batal
            </button>
            <button
              type="button"
              className={ui.modalSubmit}
              onClick={() => void submit()}
              disabled={move.isPending}
            >
              {move.isPending ? "Menyimpan..." : "Pindahkan"}
            </button>
          </div>
        </>
      }
    >
      <div className={ui.modalSection}>
        <p className="m-0 text-sm text-dark-600">
          {line.itemName}, bagian PO {formatNumber(line.qty)} {line.unitCode}.{" "}
          {isOpenPurchase(status)
            ? "Barangnya belum diterima. Jumlah ini dialihkan dari PO dan masuk stok saat barang diterima."
            : "Jumlah yang dipindahkan masuk stok dengan harga modal baris ini."}
        </p>
      </div>
      <div className={ui.modalSection}>
        <div className={ui.field}>
          <label htmlFor={`${id}-qty`} className={ui.fieldLabel}>
            Jumlah ({line.unitCode}) <span className="text-error">*</span>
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
