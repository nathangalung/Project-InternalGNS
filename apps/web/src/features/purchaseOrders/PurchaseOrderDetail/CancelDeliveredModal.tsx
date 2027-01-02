import { useId, useState } from "react"
import LoadError from "@/components/shared/LoadError"
import Modal from "@/components/shared/Modal"
import MoneyInput from "@/components/shared/MoneyInput"
import Field, { errorProps } from "@/features/ledger/Field"
import { usePoCoverage } from "@/features/purchases/hooks"
import { focusInvalid } from "@/lib/focus-invalid"
import { poName } from "@/lib/format"
import { lookupFailure } from "@/lib/lookup"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import { validateAsset } from "@/lib/upload-validation"
import type { PoCoverage, PurchaseOrderRow } from "@/types/api"
import { useCancelDeliveredPo } from "../hooks"
import { type CancelLine, cancelLines, cancelReturns, returnErrors } from "./cancelDelivered"
import { poErrorMessage } from "./poErrors"

const DOC_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls"

type Errors = {
  reason?: string
  documentKey?: string
  refundNote?: string
  lines: Record<number, string>
}

type CancelProps = { po: PurchaseOrderRow; onClose: () => void }

// Batalkan PO after delivery.
export default function CancelDeliveredModal({ po, onClose }: CancelProps) {
  const coverage = usePoCoverage(po.id)
  if (coverage.data) return <CancelForm po={po} coverage={coverage.data} onClose={onClose} />
  const failure = lookupFailure(coverage)
  return (
    <Modal title="Batalkan PO" onClose={onClose}>
      <div className="pb-4">
        {failure ? (
          <LoadError message="Gagal memuat pembelian PO." {...failure} />
        ) : (
          <p className="m-0 text-sm text-dark-500">Memuat pembelian PO...</p>
        )}
      </div>
    </Modal>
  )
}

function CancelForm({ po, coverage, onClose }: CancelProps & { coverage: PoCoverage }) {
  const id = useId()
  // A repeat stays refused.
  const [rowVersion] = useState(po.rowVersion)
  const [reason, setReason] = useState("")
  const [note, setNote] = useState("")
  const [file, setFile] = useState<File>()
  // Choices by line survive a reload
  const [picks, setPicks] = useState<Record<number, Partial<CancelLine>>>({})
  const lines = cancelLines(coverage.lines).map((l) => ({ ...l, ...picks[l.id] }))
  const [errors, setErrors] = useState<Errors>({ lines: {} })
  const [banner, setBanner] = useState<string | null>(null)
  const cancel = useCancelDeliveredPo()

  function pickFile(picked: File | undefined) {
    setFile(picked)
    setErrors((e) => ({ ...e, documentKey: picked && fileProblem(picked) }))
  }

  function setLine(lineId: number, patch: Partial<CancelLine>) {
    setPicks((all) => ({ ...all, [lineId]: { ...all[lineId], ...patch } }))
    setErrors((e) => {
      const { [lineId]: _, ...rest } = e.lines
      return { ...e, lines: rest }
    })
  }

  async function submit() {
    const found: Errors = {
      reason: reason.trim() ? undefined : "Alasan pembatalan wajib diisi.",
      documentKey: file ? fileProblem(file) : "Unggah berita acara pembatalan PO.",
      lines: {},
    }
    setErrors(found)
    setBanner(null)
    if (!file || found.reason || found.documentKey) return focusInvalid()
    const returns = cancelReturns(lines)
    try {
      await cancel.mutateAsync({
        id: po.id,
        rowVersion,
        file,
        input: { reason: reason.trim(), refundNote: note.trim() || undefined, returns },
      })
      toast.success("PO dibatalkan.")
      onClose()
    } catch (err) {
      const { banner: text, ...fields } = returnErrors(err, returns)
      setErrors(fields)
      setBanner(text && poErrorMessage(err, text))
    }
  }

  return (
    <Modal
      title={po.poNumber ? `Batalkan ${poName(po.poNumber)}` : "Batalkan PO"}
      onClose={() => !cancel.isPending && onClose()}
      footer={
        <>
          {banner && (
            <span role="alert" className="flex-1 text-[13px] text-error">
              {banner}
            </span>
          )}
          <button
            type="button"
            className={ui.modalCancel}
            onClick={onClose}
            disabled={cancel.isPending}
          >
            Batal
          </button>
          <button
            type="button"
            className={ui.modalSubmit}
            onClick={() => void submit()}
            disabled={cancel.isPending}
          >
            {cancel.isPending ? "Membatalkan..." : "Batalkan PO"}
          </button>
        </>
      }
    >
      <ul className="m-0 flex list-disc flex-col gap-1 pb-4 pl-5 text-sm leading-6 text-dark-600">
        <li>Pembatalan ini final. Kalau klien pesan lagi, buat quotation baru.</li>
        {po.invoiceNo && (
          <li>
            Invoice {po.invoiceNo} ikut dibatalkan. Kalau fakturnya sudah dibuat di Coretax,
            batalkan juga di sana.
          </li>
        )}
        <li>Uang klien yang sudah masuk muncul di Piutang sampai dikembalikan.</li>
      </ul>
      <div className={ui.modalSection}>
        <Field id={`${id}-reason`} label="Alasan" required error={errors.reason}>
          <textarea
            {...errorProps(`${id}-reason`, errors.reason)}
            rows={3}
            maxLength={500}
            className={`${ui.fieldInput} resize-y font-sans`}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value)
              setErrors((er) => ({ ...er, reason: undefined }))
            }}
          />
        </Field>
      </div>
      <div className={ui.modalSection}>
        <Field
          id={`${id}-doc`}
          label="Berita Acara"
          required
          hint="PDF, gambar, atau Excel, paling besar 20 MB."
          error={errors.documentKey}
        >
          <input
            {...errorProps(`${id}-doc`, errors.documentKey)}
            type="file"
            accept={DOC_ACCEPT}
            className={`${ui.fieldInput} font-sans`}
            onChange={(e) => pickFile(e.target.files?.[0])}
          />
        </Field>
      </div>
      <div className={ui.modalSection}>
        <Field id={`${id}-note`} label="Catatan Uang Kembali" error={errors.refundNote}>
          <textarea
            {...errorProps(`${id}-note`, errors.refundNote)}
            rows={2}
            maxLength={500}
            placeholder="Contoh: DP dikembalikan penuh lewat transfer"
            className={`${ui.fieldInput} resize-y font-sans`}
            value={note}
            onChange={(e) => {
              setNote(e.target.value)
              setErrors((er) => ({ ...er, refundNote: undefined }))
            }}
          />
        </Field>
      </div>
      {lines.length > 0 && (
        <fieldset className={`${ui.modalSection} m-0 min-w-0 border-0 p-0`}>
          <legend className={`${ui.fieldLabel} mb-2 p-0`}>Barang yang Sudah Diterima</legend>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {lines.map((l) => (
              <ReturnLine
                key={l.id}
                line={l}
                error={errors.lines[l.id]}
                onChange={(patch) => setLine(l.id, patch)}
              />
            ))}
          </ul>
        </fieldset>
      )}
      <p className="m-0 pb-4 text-[13px] text-dark-500">
        Barang yang diambil dari stok kembali ke stok. Barang yang masih dipesan masuk stok saat
        datang.
      </p>
    </Modal>
  )
}

function fileProblem(file: File): string | undefined {
  try {
    validateAsset("poDoc", file)
  } catch (err) {
    return (err as Error).message
  }
}

// A line, into stock or back.
function ReturnLine({
  line,
  error,
  onChange,
}: {
  line: CancelLine
  error?: string
  onChange: (patch: Partial<CancelLine>) => void
}) {
  const id = useId()
  return (
    <li className="flex flex-col gap-3 rounded-md border border-dark-200 p-4">
      <div className="text-sm text-dark-900 [overflow-wrap:anywhere]">
        <strong>{line.name}</strong>
        <span className="block text-[13px] text-dark-500">
          {line.purchaseNo}, {line.vendorName}, {line.qty}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-dark-900">
        {[false, true].map((back) => (
          <label key={String(back)} className="inline-flex items-center gap-2">
            <input
              type="radio"
              name={`${id}-to`}
              className={`h-4 w-4 ${ui.focusRing}`}
              checked={line.back === back}
              onChange={() => onChange({ back })}
            />
            {back ? "Retur ke Vendor" : "Masuk Stok"}
          </label>
        ))}
      </div>
      {line.back && (
        <Field
          id={`${id}-refund`}
          label="Uang Kembali dari Vendor"
          hint="Terisi harga beli, ongkir dan PPN-nya. Ubah sesuai uang yang dikembalikan vendor, atau 0 kalau tidak ada."
          error={error}
        >
          <div className={ui.prefixWrap}>
            <span className={ui.prefixLabel}>Rp</span>
            <MoneyInput
              {...errorProps(`${id}-refund`, error)}
              className={ui.prefixInput}
              placeholder="0"
              value={line.refund}
              onValueChange={(refund) => onChange({ refund })}
            />
          </div>
        </Field>
      )}
    </li>
  )
}
