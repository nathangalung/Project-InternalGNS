import type { ReactNode } from "react"
import { ui } from "@/lib/ui"

type FormActionsProps = {
  dirty: boolean
  saving: boolean
  onCancel: () => void
  onSave: () => void
  // Consequence shown before saving
  note?: ReactNode
}

// Batal and Simpan under a form.
export default function FormActions({ dirty, saving, onCancel, onSave, note }: FormActionsProps) {
  const idle = !dirty || saving
  return (
    <div className="flex flex-wrap items-center justify-end gap-3 border-t border-dark-200 pt-5">
      {note}
      <div className="flex gap-3 max-sm:w-full max-sm:*:flex-1">
        <button type="button" onClick={onCancel} disabled={idle} className={ui.btnOutline}>
          Batal
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={idle}
          className={`${ui.btnPrimary} whitespace-nowrap`}
        >
          {saving ? "Menyimpan..." : "Simpan Perubahan"}
        </button>
      </div>
    </div>
  )
}
