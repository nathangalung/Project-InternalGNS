import { useId, useState } from "react"
import { formatDate } from "@/lib/format"
import { ui } from "@/lib/ui"
import type { InvoiceDetail } from "@/types/api"

import { datesLocked, datesPatch, datesProblem, toInputDate } from "./dates"

type DatesCardProps = {
  inv: InvoiceDetail
  pending: boolean
  // Resolves on success only.
  onSave: (input: { invoiceDate?: string; dueDate?: string }) => Promise<void>
  // Payment-only roles just read dates.
  readOnly?: boolean
}

// Filed invoices show plain dates.
export default function DatesCard({ inv, pending, onSave, readOnly = false }: DatesCardProps) {
  const id = useId()
  const [invoiceDate, setInvoiceDate] = useState(() => toInputDate(inv.invoiceDate))
  const [dueDate, setDueDate] = useState(() => toInputDate(inv.dueDate))
  const locked = datesLocked(inv.status) || readOnly
  const problem = datesProblem(invoiceDate, dueDate)
  const patch = datesPatch(inv, invoiceDate, dueDate)
  const dirty = Object.keys(patch).length > 0

  async function save() {
    if (problem || !dirty) return
    try {
      await onSave(patch)
    } catch {
      // Toasted by the mutation.
    }
  }

  const terms = inv.paymentTerms && (
    <div className={locked ? "" : ui.field}>
      <dt className={locked ? "text-[13px] text-dark-600" : ui.fieldLabel}>Syarat Pembayaran</dt>
      <dd
        className={`m-0 text-sm text-dark-900 [overflow-wrap:anywhere] ${locked ? "mt-0.5" : "py-2.5"}`}
      >
        {inv.paymentTerms}
      </dd>
    </div>
  )

  return (
    <section aria-labelledby={`${id}-title`} className={`${ui.panel} flex flex-col gap-4`}>
      <h2 id={`${id}-title`} className={ui.sectionTitle}>
        Tanggal dan Jatuh Tempo
      </h2>
      {locked ? (
        <dl className="m-0 flex flex-wrap gap-x-10 gap-y-3">
          {(
            [
              ["Tanggal Invoice", inv.invoiceDate],
              ["Jatuh Tempo", inv.dueDate],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt className="text-[13px] text-dark-600">{label}</dt>
              <dd className="m-0 mt-0.5 text-sm text-dark-900">{formatDate(value) || "-"}</dd>
            </div>
          ))}
          {terms}
        </dl>
      ) : (
        <div className="flex flex-wrap items-end gap-4 max-sm:flex-col max-sm:items-stretch">
          <div className={`${ui.field} sm:w-48`}>
            <label htmlFor={`${id}-invoice`} className={ui.fieldLabel}>
              Tanggal Invoice
            </label>
            <input
              id={`${id}-invoice`}
              type="date"
              className={`${ui.fieldInput} ${ui.disabledField}`}
              value={invoiceDate}
              disabled={pending}
              onChange={(e) => setInvoiceDate(e.target.value)}
            />
          </div>
          <div className={`${ui.field} sm:w-48`}>
            <label htmlFor={`${id}-due`} className={ui.fieldLabel}>
              Jatuh Tempo
            </label>
            <input
              id={`${id}-due`}
              type="date"
              className={`${ui.fieldInput} ${ui.disabledField}`}
              value={dueDate}
              min={invoiceDate || undefined}
              disabled={pending}
              aria-invalid={problem !== null}
              aria-describedby={problem ? `${id}-problem` : undefined}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>
          <button
            type="button"
            className={ui.btnOutline}
            onClick={() => void save()}
            disabled={pending || !dirty || problem !== null}
          >
            {pending ? "Menyimpan..." : "Simpan Tanggal"}
          </button>
          {terms && <dl className="m-0">{terms}</dl>}
        </div>
      )}
      {!locked && problem && (
        <p id={`${id}-problem`} role="alert" className="m-0 text-sm text-error">
          {problem}
        </p>
      )}
      {inv.dueDateDefaulted && (
        <p className="m-0 text-sm text-dark-600">
          Syarat pembayaran tidak menyebut jumlah hari, jadi jatuh tempo memakai 30 hari.
        </p>
      )}
    </section>
  )
}
