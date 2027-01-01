import { useId, useRef, useState } from "react"
import Modal from "@/components/shared/Modal"
import { ui } from "@/lib/ui"

export type ActionModalKind = "send" | "cancel" | "replace"

type ActionModalProps = {
  kind: ActionModalKind
  invoiceNo: string
  pending: boolean
  onClose: () => void
  // Resolves on success only.
  onConfirm: (note: string) => Promise<void>
}

const COPY: Record<ActionModalKind, { title: string; submit: string }> = {
  send: { title: "Tandai Invoice Dikirim", submit: "Tandai Dikirim" },
  cancel: { title: "Batalkan Invoice", submit: "Batalkan Invoice" },
  replace: { title: "Terbitkan Invoice Pengganti", submit: "Terbitkan Pengganti" },
}

// Failures keep the modal and input.
export default function ActionModal({
  kind,
  invoiceNo,
  pending,
  onClose,
  onConfirm,
}: ActionModalProps) {
  const noteId = useId()
  const [note, setNote] = useState("")
  const [touched, setTouched] = useState(false)
  const noteRef = useRef<HTMLTextAreaElement>(null)

  const noteMissing = kind === "cancel" && note.trim() === ""
  const copy = COPY[kind]

  async function submit() {
    setTouched(true)
    if (noteMissing) {
      noteRef.current?.focus()
      return
    }
    if (pending) return
    try {
      await onConfirm(note.trim())
      onClose()
    } catch {
      // Toasted by the mutation.
    }
  }

  return (
    <Modal
      title={copy.title}
      onClose={pending ? () => {} : onClose}
      footer={
        <div className="flex w-full justify-end gap-4 max-sm:flex-col-reverse">
          <button type="button" className={ui.modalCancel} onClick={onClose} disabled={pending}>
            Batal
          </button>
          <button
            type="button"
            className={ui.modalSubmit}
            onClick={() => void submit()}
            disabled={pending}
            aria-busy={pending}
          >
            {pending ? "Menyimpan..." : copy.submit}
          </button>
        </div>
      }
    >
      <div className={`${ui.modalSection} text-sm leading-6 text-dark-600`}>
        {kind === "send" && (
          <p>
            Invoice <strong className="text-dark-900">{invoiceNo}</strong> akan ditandai sudah
            dikirim ke klien.
          </p>
        )}
        {kind === "cancel" && (
          <>
            <p>
              Invoice <strong className="text-dark-900">{invoiceNo}</strong> akan dibatalkan dan
              tidak dapat diaktifkan lagi. Setelah itu baris PO dapat diperbaiki melalui Ubah PO,
              lalu terbitkan invoice pengganti dari halaman ini.
            </p>
            <div className={ui.field}>
              <label htmlFor={noteId} className={ui.fieldLabel}>
                Alasan Pembatalan <span className="text-error">*</span>
              </label>
              <textarea
                id={noteId}
                ref={noteRef}
                rows={3}
                value={note}
                disabled={pending}
                onChange={(e) => setNote(e.target.value)}
                aria-invalid={touched && noteMissing}
                aria-describedby={touched && noteMissing ? `${noteId}-error` : undefined}
                className={`${ui.fieldInput} resize-y font-sans`}
              />
              {touched && noteMissing && (
                <p id={`${noteId}-error`} className="text-[13px] text-error">
                  Alasan pembatalan wajib diisi.
                </p>
              )}
            </div>
          </>
        )}
        {kind === "replace" && (
          <p>
            Invoice pengganti berstatus Draf akan diterbitkan untuk PO yang sama, menggantikan{" "}
            <strong className="text-dark-900">{invoiceNo}</strong>, dengan baris dan data klien saat
            ini. Pastikan PO sudah diperbaiki. Setelah pengganti terbit, baris PO terkunci lagi.
          </p>
        )}
      </div>
    </Modal>
  )
}
