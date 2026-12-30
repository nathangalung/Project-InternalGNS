import { type FormEvent, useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import { ui } from "@/lib/ui"
import { positionError } from "./wizard"

type MoveLineModalProps = {
  name: string
  position: number
  total: number
  onMove: (position: number) => void
  onClose: () => void
}

export default function MoveLineModal({
  name,
  position,
  total,
  onMove,
  onClose,
}: MoveLineModalProps) {
  const id = useId()
  const [typed, setTyped] = useState(String(position))
  const error = positionError(typed, total)

  function submit(e: FormEvent) {
    e.preventDefault()
    if (error) return
    onMove(Number(typed))
    onClose()
  }

  return (
    <Modal
      title="Pindah ke Nomor"
      onClose={onClose}
      className="max-w-[min(440px,92vw)]!"
      footer={
        <>
          <button type="button" className={ui.modalCancel} onClick={onClose}>
            Batal
          </button>
          <button
            type="submit"
            form={id}
            className={ui.modalSubmit}
            disabled={error !== null || Number(typed) === position}
          >
            Pindahkan
          </button>
        </>
      }
    >
      <form id={id} onSubmit={submit} className={ui.field}>
        <p className="m-0 text-sm leading-6 text-[#4A4455]">
          {name} sekarang di nomor {position}. Nomor produk lain ikut bergeser, isinya tetap.
        </p>
        <label htmlFor={`${id}-position`} className={ui.fieldLabel}>
          Nomor Baru (1 sampai {total})
        </label>
        <input
          id={`${id}-position`}
          className={`${ui.fieldInput} font-sans`}
          type="number"
          min={1}
          max={total}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        {error && (
          <p id={`${id}-error`} className={ui.fieldError}>
            {error}
          </p>
        )}
      </form>
    </Modal>
  )
}
