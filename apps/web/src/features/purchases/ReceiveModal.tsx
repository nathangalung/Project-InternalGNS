import { Link } from "@tanstack/react-router"
import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import MoneyInput from "@/components/shared/MoneyInput"
import { useTrailState } from "@/hooks/useNavTrail"
import { linkAction, ui } from "@/lib/ui"
import { validateAsset } from "@/lib/upload-validation"
import type { PurchaseRow } from "@/types/api"
import { usePurchaseMove } from "./hooks"
import { formFromPurchase } from "./purchaseInput"
import { missingReceipt, RECEIPT_REQUIRED } from "./purchaseStatus"
import { RECEIPT_ACCEPT } from "./ReceiptFile"

// The nota's last edit, then Diterima.
export default function ReceiveModal({ p, onClose }: { p: PurchaseRow; onClose: () => void }) {
  const id = useId()
  const move = usePurchaseMove()
  const trail = useTrailState()
  const [stored] = useState(() => formFromPurchase(p))
  const [receiptNo, setReceiptNo] = useState(stored.receiptNo)
  const [shippingCost, setShippingCost] = useState(stored.shippingCost)
  const needsFile = missingReceipt(p)
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)

  function pick(picked: File | null) {
    setFile(picked)
    setError(null)
    if (!picked) return
    try {
      validateAsset("purchaseReceipt", picked)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  async function submit() {
    if (needsFile && !file) return setError(RECEIPT_REQUIRED)
    if (error) return
    // Untouched fields keep another user's change.
    const purchaseEdits = {
      ...(receiptNo.trim() === stored.receiptNo ? {} : { receiptNo }),
      ...(shippingCost === stored.shippingCost ? {} : { shippingCost }),
    }
    const typed = Object.keys(purchaseEdits).length > 0
    if (await move.run(p, "received", file ?? undefined, false, typed ? purchaseEdits : undefined))
      onClose()
  }

  return (
    <Modal
      title={`Terima Barang ${p.purchaseNo}`}
      onClose={() => !move.isPending && onClose()}
      className="max-w-[min(520px,92vw)]!"
      footer={
        <>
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
            {move.isPending ? "Menyimpan..." : "Terima Barang"}
          </button>
        </>
      }
    >
      <p className="m-0 text-sm leading-6 text-dark-600">
        Lengkapi notanya sekarang. Setelah barang diterima, nota tidak bisa diubah lagi. Harga atau
        jumlahnya beda?{" "}
        <Link
          to="/purchases/$id/edit"
          params={{ id: String(p.id) }}
          state={trail}
          className={linkAction}
        >
          Ubah Nota Dulu
        </Link>
      </p>
      <div className={ui.field}>
        <label htmlFor={`${id}-receipt`} className={ui.fieldLabel}>
          No. Nota (Opsional)
        </label>
        <input
          id={`${id}-receipt`}
          type="text"
          className={`${ui.fieldInput} font-sans`}
          maxLength={100}
          value={receiptNo}
          onChange={(e) => setReceiptNo(e.target.value)}
        />
      </div>
      <div className={ui.field}>
        <label htmlFor={`${id}-shipping`} className={ui.fieldLabel}>
          Ongkir (Opsional)
        </label>
        <div className={ui.prefixWrap}>
          <span className={ui.prefixLabel}>Rp</span>
          <MoneyInput
            id={`${id}-shipping`}
            className={ui.prefixInput}
            placeholder="0"
            value={shippingCost}
            onValueChange={setShippingCost}
          />
        </div>
      </div>
      {needsFile && (
        <div className={ui.field}>
          <label htmlFor={`${id}-file`} className={ui.fieldLabel}>
            Berkas Nota <span className="text-error">*</span>
          </label>
          <input
            id={`${id}-file`}
            type="file"
            accept={RECEIPT_ACCEPT}
            className={`${ui.fieldInput} font-sans`}
            onChange={(e) => pick(e.target.files?.[0] ?? null)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
          />
          {error && (
            <p id={`${id}-error`} role="alert" className={ui.fieldError}>
              {error}
            </p>
          )}
        </div>
      )}
    </Modal>
  )
}
