import Modal from "@/components/shared/Modal"
import { formatNumber } from "@/lib/format"
import { ui } from "@/lib/ui"

type PriceConfirmModalProps = {
  open: boolean
  onCancel: () => void
  onConfirm: () => void
  isCostChanged: boolean
  isSellingChanged: boolean
  initialCost: number | null
  initialSelling: number | null
  currentCost: number
  currentSelling: number
}

// Confirm price changes modal.
export default function PriceConfirmModal({
  open,
  onCancel,
  onConfirm,
  isCostChanged,
  isSellingChanged,
  initialCost,
  initialSelling,
  currentCost,
  currentSelling,
}: PriceConfirmModalProps) {
  if (!open) return null
  return (
    <Modal
      title="Konfirmasi Perubahan Harga"
      onClose={onCancel}
      className="max-w-[min(440px,92vw)]!"
      footer={
        <div className="flex gap-4 max-sm:w-full max-sm:*:flex-1 max-sm:*:px-4">
          <button type="button" className={ui.modalCancel} onClick={onCancel}>
            Batal
          </button>
          <button type="button" className={ui.modalSubmit} onClick={onConfirm}>
            Ya, Ubah
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 text-sm text-dark-700">
        <p className="leading-[1.5] text-dark-600">Apakah Anda yakin mengubah:</p>
        <ul className="list-disc pl-5">
          {isCostChanged && initialCost !== null && (
            <li className="mb-2">
              Harga beli dari{" "}
              <strong className="whitespace-nowrap">Rp{formatNumber(initialCost)}</strong> menjadi{" "}
              <strong className="whitespace-nowrap">Rp{formatNumber(currentCost)}</strong>
            </li>
          )}
          {isSellingChanged && initialSelling !== null && (
            <li>
              Harga jual dari{" "}
              <strong className="whitespace-nowrap">Rp{formatNumber(initialSelling)}</strong>{" "}
              menjadi{" "}
              <strong className="whitespace-nowrap">Rp{formatNumber(currentSelling)}</strong>
            </li>
          )}
        </ul>
      </div>
    </Modal>
  )
}
