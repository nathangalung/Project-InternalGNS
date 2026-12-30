import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import { errorMessage, isVersionConflict } from "@/lib/errors"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import type { PurchaseRow } from "@/types/api"
import { REFRESHED_PURCHASE } from "./helpers"
import { useChangePurchaseStatus } from "./hooks"

// Batalkan Pembelian with a reason.
export default function CancelPurchaseModal({
  p,
  onClose,
}: {
  p: PurchaseRow
  onClose: () => void
}) {
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  const move = useChangePurchaseStatus()
  const id = useId()

  async function submit() {
    if (reason.trim() === "") {
      setError("Alasan pembatalan wajib diisi.")
      return
    }
    try {
      await move.mutateAsync({
        id: p.id,
        rowVersion: p.rowVersion,
        input: { to: "cancelled", reason: reason.trim() },
      })
      toast.success("Pembelian dibatalkan.")
      onClose()
    } catch (err) {
      setError(
        isVersionConflict(err)
          ? REFRESHED_PURCHASE
          : errorMessage(err, "Gagal membatalkan pembelian."),
      )
    }
  }

  return (
    <Modal
      title={`Batalkan Pembelian ${p.purchaseNo}?`}
      onClose={() => !move.isPending && onClose()}
      footer={
        <>
          <button
            type="button"
            className={ui.modalCancel}
            onClick={onClose}
            disabled={move.isPending}
          >
            Kembali
          </button>
          <button
            type="button"
            className={ui.modalSubmit}
            onClick={() => void submit()}
            disabled={move.isPending}
          >
            {move.isPending ? "Menyimpan..." : "Batalkan Pembelian"}
          </button>
        </>
      }
    >
      <div className={ui.modalSection}>
        <p className="m-0 text-sm text-[#4A4455]">
          {p.status === "received"
            ? "Barang yang sudah masuk stok dari nota ini akan dikeluarkan lagi dan biayanya tidak dihitung lagi."
            : "Barang di nota ini tidak jadi diterima."}{" "}
          Barang untuk PO muncul lagi sebagai belum dibeli.
        </p>
      </div>
      <div className={ui.modalSection}>
        <div className={ui.field}>
          <label htmlFor={`${id}-reason`} className={ui.fieldLabel}>
            Alasan Pembatalan <span className="text-primary-700">*</span>
          </label>
          <textarea
            id={`${id}-reason`}
            className={`${ui.fieldInput} min-h-24 font-sans`}
            maxLength={500}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value)
              setError(null)
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-reason-error` : undefined}
          />
          {error && (
            <p id={`${id}-reason-error`} role="alert" className={ui.fieldError}>
              {error}
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}
