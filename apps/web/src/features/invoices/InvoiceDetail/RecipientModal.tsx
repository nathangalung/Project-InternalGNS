import { useState } from "react"
import LoadError from "@/components/shared/LoadError"
import Modal from "@/components/shared/Modal"
import { useClientContacts } from "@/features/clients/hooks"
import { errorMessage } from "@/lib/errors"
import { formatPhone } from "@/lib/format"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import type { InvoiceDetail } from "@/types/api"
import { useUpdateInvoiceRecipient } from "../hooks"
import {
  COMPANY_RECIPIENT,
  type RecipientChoice,
  recipientChoice,
  recipientInput,
} from "./recipient"

type RecipientModalProps = {
  inv: InvoiceDetail
  onClose: () => void
}

// A single option row.
function Option({
  selected,
  title,
  detail,
  onPick,
}: {
  selected: boolean
  title: string
  detail?: string
  onPick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={selected}
      className={`flex w-full flex-col rounded-md border px-4 py-3 text-left ${ui.focusRing} ${
        selected ? "border-primary-700 bg-primary-50" : "border-dark-200 bg-white hover:bg-dark-50"
      }`}
    >
      <span className="text-sm font-semibold text-dark-900">{title}</span>
      {detail && <span className="mt-0.5 wrap-anywhere text-[13px] text-dark-600">{detail}</span>}
    </button>
  )
}

// Ganti Penerima: a narahubung or the company.
export default function RecipientModal({ inv, onClose }: RecipientModalProps) {
  const {
    data: contacts,
    isPending,
    isError,
    isFetching,
    refetch,
  } = useClientContacts(inv.companyClientId)
  // As opened, like the pick
  const [rowVersion] = useState(inv.rowVersion)
  const [picked, setPicked] = useState<RecipientChoice | undefined>(recipientChoice(inv))
  const [banner, setBanner] = useState<string | null>(null)
  const update = useUpdateInvoiceRecipient()
  const active = contacts ?? []
  // A deactivated recipient cannot be kept.
  const choice = picked === "company" || active.some((c) => c.id === picked) ? picked : undefined

  async function submit() {
    if (choice === undefined || update.isPending) return
    setBanner(null)
    try {
      await update.mutateAsync({
        id: inv.id,
        input: recipientInput(choice),
        rowVersion,
      })
      toast.success("Penerima invoice diperbarui.")
      onClose()
    } catch (err) {
      setBanner(errorMessage(err, "Gagal mengganti penerima invoice."))
    }
  }

  return (
    <Modal
      title="Ganti Penerima"
      onClose={onClose}
      className="max-w-[min(520px,92vw)]!"
      footer={
        <>
          {banner && (
            <span role="alert" className="flex-1 text-[13px] text-error">
              {banner}
            </span>
          )}
          <button type="button" className={ui.modalCancel} onClick={onClose}>
            Batal
          </button>
          <button
            type="button"
            className={ui.modalSubmit}
            onClick={() => void submit()}
            disabled={choice === undefined || update.isPending}
          >
            {update.isPending ? "Menyimpan..." : "Simpan"}
          </button>
        </>
      }
    >
      <div className={ui.modalSection}>
        <p className="mb-3 text-sm leading-6 text-dark-600">
          Penerima adalah kepada siapa invoice ini dikirim dan ditagih.
        </p>
        <div className="flex flex-col gap-2">
          <Option
            selected={choice === "company"}
            title={COMPANY_RECIPIENT}
            detail={inv.companyEmail || "Klien ini belum memiliki email perusahaan."}
            onPick={() => setPicked("company")}
          />
          {isError ? (
            <LoadError
              message="Gagal memuat narahubung."
              onRetry={() => void refetch()}
              retrying={isFetching}
            />
          ) : isPending ? (
            <p className="text-sm text-dark-600">Memuat narahubung...</p>
          ) : (
            active.map((c) => (
              <Option
                key={c.id}
                selected={choice === c.id}
                title={c.title ? `${c.name} (${c.title})` : c.name}
                detail={
                  [formatPhone(c.dialCode, c.phone), c.email].filter(Boolean).join(" · ") ||
                  undefined
                }
                onPick={() => setPicked(c.id)}
              />
            ))
          )}
        </div>
      </div>
    </Modal>
  )
}
