import { useId, useRef, useState } from "react"
import Modal from "@/components/shared/Modal"
import { todayInJakarta } from "@/lib/date-range"
import { ui } from "@/lib/ui"
import { paidDateProblem } from "./helpers"

export type ActionModalKind = "send" | "pay" | "cancel" | "replace"

type ActionModalProps = {
  kind: ActionModalKind
  invoiceNo: string
  pending: boolean
  // Earliest paid day, YYYY-MM-DD.
  invoiceDate?: string
  // Finance input must attach proof.
  proofRequired?: boolean
  onClose: () => void
  // Resolves on success only.
  onConfirm: (input: { note: string; proof?: File; paidDate?: string }) => Promise<void>
}

const PROOF_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls"

const COPY: Record<ActionModalKind, { title: string; submit: string }> = {
  send: { title: "Tandai Invoice Dikirim", submit: "Tandai Dikirim" },
  pay: { title: "Tandai Invoice Dibayar", submit: "Tandai Dibayar" },
  cancel: { title: "Batalkan Invoice", submit: "Batalkan Invoice" },
  replace: { title: "Terbitkan Invoice Pengganti", submit: "Terbitkan Pengganti" },
}

// Failures keep the modal and input.
export default function ActionModal({
  kind,
  invoiceNo,
  pending,
  invoiceDate = "",
  proofRequired = false,
  onClose,
  onConfirm,
}: ActionModalProps) {
  const noteId = useId()
  const proofId = useId()
  const paidId = useId()
  const [today] = useState(todayInJakarta)
  const [paidDate, setPaidDate] = useState(today)
  const [note, setNote] = useState("")
  const [proof, setProof] = useState<File | undefined>()
  const [touched, setTouched] = useState(false)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const proofRef = useRef<HTMLInputElement>(null)

  const noteMissing = kind === "cancel" && note.trim() === ""
  const paidProblem = kind === "pay" ? paidDateProblem(paidDate, invoiceDate, today) : null
  const proofMissing = kind === "pay" && proofRequired && !proof
  const copy = COPY[kind]

  async function submit() {
    setTouched(true)
    if (noteMissing) {
      noteRef.current?.focus()
      return
    }
    if (paidProblem || proofMissing || pending) return
    try {
      await onConfirm({ note: note.trim(), proof, paidDate: kind === "pay" ? paidDate : undefined })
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
            {pending ? "Menyimpan…" : copy.submit}
          </button>
        </div>
      }
    >
      <div className={`${ui.modalSection} text-sm leading-6 text-[#4A4455]`}>
        {kind === "send" && (
          <p>
            Invoice <strong className="text-dark-900">{invoiceNo}</strong> akan ditandai sudah
            dikirim ke klien.
          </p>
        )}
        {kind === "pay" && (
          <>
            <p>
              Invoice <strong className="text-dark-900">{invoiceNo}</strong> akan ditandai Dibayar.
              Setelah itu status, tanggal, dan lampiran invoice tidak dapat diubah lagi.
            </p>
            <div className={ui.field}>
              <label htmlFor={paidId} className={ui.fieldLabel}>
                Tanggal Pembayaran
              </label>
              <input
                id={paidId}
                type="date"
                value={paidDate}
                min={invoiceDate || undefined}
                max={today}
                disabled={pending}
                onChange={(e) => setPaidDate(e.target.value)}
                aria-invalid={touched && paidProblem !== null}
                aria-describedby={touched && paidProblem ? `${paidId}-error` : undefined}
                className={`${ui.fieldInput} h-11 min-w-0 font-sans`}
              />
              {touched && paidProblem && (
                <p id={`${paidId}-error`} className="text-caption text-[#B91C1C]">
                  {paidProblem}
                </p>
              )}
            </div>
            <div className={ui.field}>
              <label htmlFor={proofId} className={ui.fieldLabel}>
                {proofRequired ? "Bukti Pembayaran" : "Bukti Pembayaran (opsional)"}
              </label>
              <input
                ref={proofRef}
                id={proofId}
                type="file"
                tabIndex={-1}
                accept={PROOF_ACCEPT}
                disabled={pending}
                onChange={(e) => setProof(e.target.files?.[0])}
                aria-invalid={touched && proofMissing}
                aria-describedby={touched && proofMissing ? `${proofId}-error` : undefined}
                className="sr-only"
              />
              <div className="flex min-w-0 items-center gap-3">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => proofRef.current?.click()}
                  aria-describedby={touched && proofMissing ? `${proofId}-error` : undefined}
                  className={`${ui.btnOutline} shrink-0 whitespace-nowrap px-4`}
                >
                  Pilih Berkas
                </button>
                <span className="min-w-0 truncate text-sm text-dark-900" title={proof?.name}>
                  {proof?.name ?? "Belum ada berkas dipilih"}
                </span>
              </div>
              <p className="text-caption text-dark-500">PDF, gambar, atau Excel, maksimal 20 MB.</p>
              {touched && proofMissing && (
                <p id={`${proofId}-error`} className="text-caption text-[#B91C1C]">
                  Lampirkan bukti pembayaran untuk menandai invoice Dibayar.
                </p>
              )}
            </div>
          </>
        )}
        {kind === "cancel" && (
          <>
            <p>
              Invoice <strong className="text-dark-900">{invoiceNo}</strong> akan dibatalkan.
              Pembatalan tidak dapat dikembalikan. Setelah itu baris PO dapat diperbaiki melalui
              Ubah PO, lalu terbitkan invoice pengganti dari halaman ini.
            </p>
            <div className={ui.field}>
              <label htmlFor={noteId} className={ui.fieldLabel}>
                Alasan Pembatalan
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
                <p id={`${noteId}-error`} className="text-caption text-[#B91C1C]">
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
