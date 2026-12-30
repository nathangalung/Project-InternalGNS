import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import { ui } from "@/lib/ui"
import { validateAsset } from "@/lib/upload-validation"
import type { PurchaseRow } from "@/types/api"
import { NOTA_FIRST } from "./helpers"
import { usePurchaseMove } from "./hooks"
import { RECEIPT_ACCEPT } from "./ReceiptFile"

// Nota file, then Diterima.
export default function ReceiveModal({ p, onClose }: { p: PurchaseRow; onClose: () => void }) {
  const id = useId()
  const move = usePurchaseMove()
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
    if (!file) return setError(NOTA_FIRST)
    if (error) return
    if (await move.run(p, "received", file)) onClose()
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
            {move.isPending ? "Menyimpan..." : "Unggah dan Terima"}
          </button>
        </>
      }
    >
      <div className={ui.field}>
        <p className="m-0 text-sm leading-6 text-[#4A4455]">
          Nota ini belum punya berkas. Unggah foto atau PDF notanya, lalu barang dicatat diterima.
        </p>
        <label htmlFor={`${id}-file`} className={ui.fieldLabel}>
          Berkas Nota <span className="text-primary-700">*</span>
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
    </Modal>
  )
}
