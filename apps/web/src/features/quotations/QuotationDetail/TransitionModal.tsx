import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import { useChangeQuotationStatus } from "@/features/quotations/hooks"
import type { BelowCost } from "@/features/quotations/lines"
import type { Status } from "@/features/quotations/types"
import { isVersionConflict } from "@/lib/errors"
import { formatRupiah } from "@/lib/format"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import type { QuotationTransition } from "@/types/api"
import { fieldError, transitionCopy } from "../status"

type TransitionModalProps = {
  quotationId: number
  // Version the user is looking at
  rowVersion: number
  current: Status
  transition: QuotationTransition
  // Sold under harga beli, warned on send
  belowCost?: BelowCost[]
  onClose: () => void
}

// A required note blocks submit.
export default function TransitionModal({
  quotationId,
  rowVersion,
  current,
  transition,
  belowCost = [],
  onClose,
}: TransitionModalProps) {
  const noteId = useId()
  const errorId = useId()
  const [note, setNote] = useState("")
  const change = useChangeQuotationStatus()
  const copy = transitionCopy(transition, current)
  const trimmed = note.trim()
  const blocked = transition.requiresNote && trimmed === ""
  const noteErr = fieldError(change.error, "note")

  function submit() {
    if (blocked || change.isPending) return
    change.mutate(
      { id: quotationId, status: transition.to, rowVersion, note: trimmed || undefined },
      {
        onSuccess: () => {
          toast.success(`Status quotation diubah menjadi ${transition.label}.`)
          onClose()
        },
        // The reloaded page needs a fresh look.
        onError: (err) => {
          if (isVersionConflict(err)) onClose()
        },
      },
    )
  }

  return (
    <Modal
      title={copy.title}
      onClose={onClose}
      className="max-w-[min(520px,92vw)]!"
      footer={
        <>
          <button type="button" className={ui.modalCancel} onClick={onClose}>
            Batal
          </button>
          <button
            type="button"
            className={ui.modalSubmit}
            onClick={submit}
            disabled={blocked || change.isPending}
          >
            {change.isPending ? "Menyimpan…" : copy.submit}
          </button>
        </>
      }
    >
      <div className={ui.modalSection}>
        <p className="text-sm leading-6 text-[#4A4455]">{copy.body}</p>
        {transition.to === "sent" && belowCost.length > 0 && (
          <div
            role="alert"
            className="rounded-lg border border-[rgba(245,158,11,0.4)] bg-[rgba(245,158,11,0.06)] px-4 py-3 text-[#92400E]"
          >
            <p className="m-0 text-sm font-medium">
              {belowCost.length} produk dijual di bawah harga beli. Periksa lagi sebelum dikirim.
            </p>
            <ul className="m-0 mt-2 list-none p-0 text-xs leading-5">
              {belowCost.map((line) => (
                <li key={line.id}>
                  Produk {line.position} ({line.name}): harga jual {formatRupiah(line.sellingPrice)}
                  , harga beli {formatRupiah(line.costPrice)}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className={ui.field}>
          <label htmlFor={noteId} className={ui.fieldLabel}>
            {transition.requiresNote ? (
              <>
                Alasan <span className="text-primary-700">*</span>
              </>
            ) : (
              "Catatan (opsional)"
            )}
          </label>
          <textarea
            id={noteId}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            required={transition.requiresNote}
            aria-invalid={noteErr ? true : undefined}
            aria-describedby={noteErr ? errorId : undefined}
            placeholder={
              transition.requiresNote ? "Tuliskan alasan perubahan status" : "Tambahkan catatan"
            }
            className={`${ui.fieldInput} min-h-[96px] resize-y font-sans`}
          />
          {noteErr && (
            <p id={errorId} className="text-xs text-[#DC2626]">
              {noteErr}
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}
