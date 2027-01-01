import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import { ui } from "@/lib/ui"

type ReasonModalProps = {
  // e.g. "Dibatalkan"
  statusLabel: string
  // What it does, when no reason is needed
  effect?: string
  submitting: boolean
  onClose: () => void
  onSubmit: (note: string) => void
}

// Asked before a final move.
export default function ReasonModal({
  statusLabel,
  effect,
  submitting,
  onClose,
  onSubmit,
}: ReasonModalProps) {
  const id = useId()
  const [note, setNote] = useState("")
  const trimmed = note.trim()

  return (
    <Modal
      title={`Ubah Status Menjadi ${statusLabel}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={ui.modalCancel} onClick={onClose}>
            Batal
          </button>
          <button
            type="button"
            className={ui.modalSubmit}
            disabled={(!effect && trimmed === "") || submitting}
            onClick={() => onSubmit(trimmed)}
          >
            {submitting ? "Menyimpan..." : "Simpan"}
          </button>
        </>
      }
    >
      <div className={ui.modalSection}>
        <p className="m-0 text-[13px] leading-[1.5] text-dark-600">
          {effect
            ? `Setelah ${statusLabel}, hanya Super Admin yang dapat membatalkan PO ini. ${effect}`
            : `Status ${statusLabel} bersifat final. Alasannya tersimpan di riwayat status PO.`}
        </p>
        <div className={ui.field} hidden={effect !== undefined}>
          <label htmlFor={id} className={ui.fieldLabel}>
            Alasan <span className="text-error">*</span>
          </label>
          <textarea
            id={id}
            rows={4}
            required
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className={`${ui.fieldInput} resize-y font-sans`}
          />
        </div>
      </div>
    </Modal>
  )
}
