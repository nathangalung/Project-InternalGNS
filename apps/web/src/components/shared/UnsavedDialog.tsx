import Modal from "@/components/shared/Modal"
import type { useUnsavedGuard } from "@/hooks/useUnsavedGuard"
import { ui } from "@/lib/ui"

type UnsavedDialogProps = { blocker: ReturnType<typeof useUnsavedGuard>["blocker"] }

// Leaving drops the typed input.
export default function UnsavedDialog({ blocker }: UnsavedDialogProps) {
  if (blocker.status !== "blocked") return null
  return (
    <Modal
      title="Tinggalkan Halaman Ini?"
      onClose={blocker.reset}
      footer={
        <>
          <button type="button" className={ui.modalCancel} onClick={blocker.reset}>
            Tetap di Sini
          </button>
          <button type="button" className={ui.modalSubmit} onClick={blocker.proceed}>
            Tinggalkan
          </button>
        </>
      }
    >
      <div className={ui.modalSection}>
        <p className="m-0 text-sm text-[#4A4455]">Perubahan yang belum disimpan akan hilang.</p>
      </div>
    </Modal>
  )
}
