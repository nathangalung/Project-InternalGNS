import Modal from "@/components/shared/Modal"
import { ui } from "@/lib/ui"

type CoretaxConfirmModalProps = {
  message: string
  onConfirm: () => void
  onClose: () => void
}

// Confirms a repeat Coretax export.
export default function CoretaxConfirmModal({
  message,
  onConfirm,
  onClose,
}: CoretaxConfirmModalProps) {
  return (
    <Modal
      title="Sudah Pernah Diekspor ke Coretax"
      onClose={onClose}
      footer={
        <div className="flex w-full justify-end gap-4 max-sm:flex-col-reverse">
          <button type="button" className={ui.modalCancel} onClick={onClose}>
            Batal
          </button>
          <button
            type="button"
            className={ui.modalSubmit}
            onClick={() => {
              onClose()
              onConfirm()
            }}
          >
            Tetap Ekspor
          </button>
        </div>
      }
    >
      <p className={`${ui.modalSection} text-sm leading-6 text-[#4A4455]`}>{message}</p>
    </Modal>
  )
}
