import { useState } from "react"
import EntityLink from "@/components/shared/EntityLink"
import LoadError from "@/components/shared/LoadError"
import Modal from "@/components/shared/Modal"
import { useClientContacts } from "@/features/clients/hooks"
import { useUpdateQuotationContact } from "@/features/quotations/hooks"
import { formatPhone } from "@/lib/format"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"

type ContactModalProps = {
  quotationId: number
  companyId: number
  // Preselected when still active
  contactId?: number
  onClose: () => void
}

// Accepted quotation re-picks here, PO follows.
export default function ContactModal({
  quotationId,
  companyId,
  contactId,
  onClose,
}: ContactModalProps) {
  const { data: contacts, isPending, isError, isFetching, refetch } = useClientContacts(companyId)
  const [picked, setPicked] = useState<number | undefined>(contactId)
  const update = useUpdateQuotationContact()
  const active = contacts ?? []
  const choice = active.some((c) => c.id === picked) ? picked : undefined

  function submit() {
    if (choice === undefined || update.isPending) return
    update.mutate(
      { id: quotationId, contactId: choice },
      {
        onSuccess: () => {
          toast.success("Narahubung quotation diperbarui.")
          onClose()
        },
      },
    )
  }

  return (
    <Modal
      title="Ganti Narahubung"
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
            disabled={choice === undefined || update.isPending}
          >
            {update.isPending ? "Menyimpan..." : "Simpan"}
          </button>
        </>
      }
    >
      <div className={ui.modalSection}>
        {isError ? (
          <LoadError
            message="Gagal memuat narahubung."
            onRetry={() => void refetch()}
            retrying={isFetching}
          />
        ) : isPending ? (
          <p className="text-sm text-dark-600">Memuat narahubung...</p>
        ) : active.length === 0 ? (
          <p className="text-sm leading-6 text-dark-600">
            Klien ini belum memiliki narahubung aktif. Tambahkan narahubung di{" "}
            <EntityLink kind="client" id={companyId}>
              halaman klien
            </EntityLink>{" "}
            terlebih dahulu.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {active.map((c) => {
              const selected = c.id === choice
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setPicked(c.id)}
                  aria-pressed={selected}
                  className={`flex w-full flex-col rounded-md border bg-white px-4 py-3 text-left ${ui.focusRing} ${
                    selected
                      ? "border-primary-700 ring-1 ring-primary-700"
                      : "border-dark-300 hover:border-dark-400"
                  }`}
                >
                  <span className="text-sm font-semibold text-dark-900">
                    {c.name}
                    {c.title && (
                      <span className="ml-2 text-[13px] font-normal text-dark-600">{c.title}</span>
                    )}
                  </span>
                  {(c.phone || c.email) && (
                    <span className="mt-0.5 text-[13px] text-dark-600">
                      {[formatPhone(c.dialCode, c.phone), c.email].filter(Boolean).join(", ")}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </Modal>
  )
}
