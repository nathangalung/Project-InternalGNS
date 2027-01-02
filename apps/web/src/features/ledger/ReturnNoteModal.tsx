import { useId, useState } from "react"
import LoadError from "@/components/shared/LoadError"
import Modal from "@/components/shared/Modal"
import MoneyInput from "@/components/shared/MoneyInput"
import { todayInJakarta } from "@/lib/date-range"
import { isVersionConflict } from "@/lib/errors"
import { focusInvalid } from "@/lib/focus-invalid"
import { formErrors } from "@/lib/form-errors"
import { formatDate, formatRupiah, poName } from "@/lib/format"
import { lookupFailure } from "@/lib/lookup"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import type { PayableRow, PurchaseReturnRow } from "@/types/api"
import Field, { errorProps } from "./Field"
import { usePurchaseReturns, useSetReturnNote } from "./hooks"
import {
  type ReturnNoteErrors,
  type ReturnNoteForm,
  returnNoteErrors,
  returnNoteForm,
  returnNoteInput,
} from "./returnNoteForm"
import SaveFooter from "./SaveFooter"
import { STALE_TAX_INVOICE } from "./TaxModal"

const FIELDS = ["ppnAmount", "noteNo", "noteDate"] as const

type Props = { row: PayableRow; onClose: () => void }

// The PPN of goods sent back.
export default function ReturnNoteModal({ row, onClose }: Props) {
  const returns = usePurchaseReturns(row.purchaseId)
  if (returns.data && returns.data.length > 0) {
    return <NoteForm row={row} returns={returns.data} onClose={onClose} />
  }
  const failure = lookupFailure(returns)
  return (
    <Modal title="Nota Retur" onClose={onClose}>
      <div className="pb-4">
        {failure ? (
          <LoadError message="Gagal memuat retur." {...failure} />
        ) : (
          <p className="m-0 text-sm text-dark-500">
            {returns.data ? "Tidak ada retur di pembelian ini." : "Memuat retur..."}
          </p>
        )}
      </div>
    </Modal>
  )
}

const returnLabel = (r: PurchaseReturnRow) =>
  `${r.poNumber ? poName(r.poNumber) : "PO tanpa nomor"}, ${formatDate(r.returnedOn)}`

function NoteForm({ row: live, returns: read, onClose }: Props & { returns: PurchaseReturnRow[] }) {
  const id = useId()
  // As opened, like the form
  const [{ row, returns }] = useState({ row: live, returns: read })
  const [today] = useState(todayInJakarta)
  // The first without a note.
  const [picked, setPicked] = useState(() => returns.find((r) => !r.noteNo) ?? returns[0])
  const [form, setForm] = useState<ReturnNoteForm>(() => returnNoteForm(picked))
  const [errors, setErrors] = useState<ReturnNoteErrors>({})
  const [banner, setBanner] = useState<string | null>(null)
  const save = useSetReturnNote()

  function pick(poId: number) {
    const next = returns.find((r) => r.poId === poId) ?? picked
    setPicked(next)
    setForm(returnNoteForm(next))
    setErrors({})
    setBanner(null)
  }

  function set(key: keyof ReturnNoteForm, value: string) {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors((e) => ({ ...e, [key]: undefined }))
  }

  async function submit() {
    const found = returnNoteErrors(form, today, row.taxInvoiceDate)
    setErrors(found)
    setBanner(null)
    if (Object.keys(found).length > 0) return focusInvalid()
    try {
      await save.mutateAsync({
        id: row.purchaseId,
        poId: picked.poId,
        input: returnNoteInput(form),
        rowVersion: row.rowVersion,
      })
      toast.success("Nota retur disimpan.")
      onClose()
    } catch (err) {
      if (isVersionConflict(err)) return setBanner(STALE_TAX_INVOICE)
      const split = formErrors(err, FIELDS, "Gagal menyimpan nota retur.")
      setErrors(split.fields)
      setBanner(split.banner)
      if (Object.keys(split.fields).length > 0) focusInvalid()
    }
  }

  return (
    <Modal
      title="Nota Retur"
      onClose={() => !save.isPending && onClose()}
      footer={
        <SaveFooter
          banner={banner}
          pending={save.isPending}
          onCancel={onClose}
          onSave={() => void submit()}
        />
      }
    >
      <p className="m-0 pb-4 text-sm leading-6 text-dark-600">
        <strong className="text-dark-900">{row.purchaseNo}</strong>, {row.vendorName}. Buat nota
        returnya di Coretax dulu, lalu salin ke sini. PPN Masukan berkurang di bulan tanggal nota
        retur.
        {returns.length === 1 && (
          <span className="mt-2 block text-dark-900">
            {returnLabel(picked)}, uang kembali {formatRupiah(picked.refundAmount)}
          </span>
        )}
      </p>
      {returns.length > 1 && (
        <div className={ui.modalSection}>
          <Field
            id={`${id}-return`}
            label="Retur"
            hint={`Uang kembali ${formatRupiah(picked.refundAmount)}.`}
          >
            <select
              id={`${id}-return`}
              className={`${ui.fieldInput} font-sans`}
              value={picked.poId}
              onChange={(e) => pick(Number(e.target.value))}
            >
              {returns.map((r) => (
                <option key={r.poId} value={r.poId}>
                  {returnLabel(r)}
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}
      <div className={`${ui.modalSection} ${ui.row2}`}>
        <Field id={`${id}-no`} label="No. Nota Retur" error={errors.noteNo}>
          <input
            {...errorProps(`${id}-no`, errors.noteNo)}
            className={`${ui.fieldInput} font-sans`}
            maxLength={40}
            value={form.noteNo}
            onChange={(e) => set("noteNo", e.target.value)}
          />
        </Field>
        <Field id={`${id}-day`} label="Tanggal Nota Retur" error={errors.noteDate}>
          <input
            {...errorProps(`${id}-day`, errors.noteDate)}
            type="date"
            min={row.taxInvoiceDate}
            max={today}
            className={`${ui.fieldInput} font-sans`}
            value={form.noteDate}
            onChange={(e) => set("noteDate", e.target.value)}
          />
        </Field>
      </div>
      <div className={ui.modalSection}>
        <Field
          id={`${id}-ppn`}
          label="PPN"
          hint="Terisi PPN dari barang yang diretur. Samakan dengan nota returnya."
          error={errors.ppnAmount}
        >
          <div className={ui.prefixWrap}>
            <span className={ui.prefixLabel}>Rp</span>
            <MoneyInput
              {...errorProps(`${id}-ppn`, errors.ppnAmount)}
              className={ui.prefixInput}
              placeholder="0"
              value={form.ppnAmount}
              onValueChange={(v) => set("ppnAmount", v)}
            />
          </div>
        </Field>
      </div>
    </Modal>
  )
}
