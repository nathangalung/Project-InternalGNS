import { useRef, useState } from "react"
import Modal from "@/components/shared/Modal"
import { errorMessage } from "@/lib/errors"
import { ui } from "@/lib/ui"
import { validateAsset } from "@/lib/upload-validation"
import type { PoDetails } from "./hooks"
import {
  PO_NUMBER_REQUIRED_MESSAGE,
  type PoDetailsErrors,
  poNumberRequired,
  poRef,
  uploadRules,
} from "./PurchaseOrderDetail/poEditRules"
import type { PoRow } from "./types"

// Mirrors the poDoc upload policy.
const PO_DOC_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls"

type UploadPoModalProps = {
  row: PoRow
  hasExistingFile?: boolean
  // Saving, blocks a double submit
  submitting?: boolean
  // Filed invoice freezes number and date
  detailsLocked?: boolean
  // Invoice lookup in flight, fields wait
  checking?: boolean
  onClose: () => void
  // Details refusal, null once saved
  onSubmit: (file: File | null, details: PoDetails) => Promise<PoDetailsErrors | null>
}

export default function UploadPoModal({
  row,
  hasExistingFile = false,
  submitting = false,
  detailsLocked = false,
  checking = false,
  onClose,
  onSubmit,
}: UploadPoModalProps) {
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string>("")
  const [numberError, setNumberError] = useState<string>("")
  const [dateError, setDateError] = useState<string>("")
  const [draftNumber, setDraftNumber] = useState(row.poNumber ?? "")
  const [draftDate, setDraftDate] = useState(row.poDate.slice(0, 10))
  // As opened, like the drafts
  const [rowVersion] = useState(row.rowVersion)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const rules = uploadRules(row.status, hasExistingFile, detailsLocked)
  const detailsFrozen = detailsLocked || checking
  // Work in progress keeps its number.
  const numberRequired = poNumberRequired(row.status)
  const showNumberHint = !detailsLocked && !numberRequired
  // Locked form sends the stored values.
  const poNumber = detailsLocked ? (row.poNumber ?? "") : draftNumber
  const poDate = detailsLocked ? row.poDate.slice(0, 10) : draftDate
  const isEdit = hasExistingFile || rules.fileLocked

  const formattedSize = file
    ? file.size > 1024 * 1024
      ? `${(file.size / (1024 * 1024)).toFixed(2)} MB`
      : `${(file.size / 1024).toFixed(0)} KB`
    : ""

  function handlePick(f: File | undefined) {
    if (!f) return
    try {
      validateAsset("poDoc", f)
    } catch (err) {
      setError(errorMessage(err, "Berkas PO tidak valid."))
      return
    }
    setError("")
    setFile(f)
  }

  const canSubmit =
    !submitting &&
    !checking &&
    rules.editable &&
    (!rules.needsFile || file !== null) &&
    poDate !== ""

  async function handleSubmit() {
    if (rules.needsFile && !file) {
      setError("Berkas PO wajib diunggah.")
      return
    }
    if (numberRequired && !poNumber.trim()) {
      setNumberError(PO_NUMBER_REQUIRED_MESSAGE)
      return
    }
    if (!poDate) {
      setError("Tanggal PO wajib diisi.")
      return
    }
    setError("")
    setNumberError("")
    setDateError("")
    const refused = await onSubmit(file, { poNumber: poNumber.trim(), poDate, rowVersion })
    if (!refused) return
    setNumberError(refused.fields.poNumber ?? "")
    setDateError(refused.fields.poDate ?? "")
    setError(refused.banner ?? "")
  }

  return (
    <Modal
      onClose={onClose}
      title={
        <>
          <span className="block">
            {isEdit ? "Ubah Detail Purchase Order" : "Unggah Berkas PO"}
          </span>
          <span className="mt-1 block text-[13px] font-normal leading-6 text-dark-600">
            {poRef(row)}, {row.client}
          </span>
        </>
      }
      footer={
        <>
          <button type="button" className={ui.modalCancel} onClick={onClose}>
            Batal
          </button>
          <button
            type="button"
            className={ui.modalSubmit}
            onClick={() => void handleSubmit()}
            disabled={!canSubmit}
          >
            {submitting ? "Menyimpan..." : isEdit ? "Simpan" : "Unggah"}
          </button>
        </>
      }
    >
      <div className={ui.modalSection}>
        <div className={ui.field}>
          <label htmlFor="po-number" className={ui.fieldLabel}>
            Nomor PO {numberRequired && <span className="text-error">*</span>}
          </label>
          <input
            id="po-number"
            type="text"
            value={poNumber}
            maxLength={50}
            onChange={(e) => {
              setDraftNumber(e.target.value)
              setNumberError("")
            }}
            disabled={detailsFrozen}
            aria-invalid={numberError !== "" || undefined}
            aria-describedby={
              detailsLocked
                ? "po-details-locked"
                : numberError
                  ? "po-number-error"
                  : showNumberHint
                    ? "po-number-hint"
                    : undefined
            }
            className={`${ui.fieldInput} ${ui.disabledField}`}
          />
          {numberError ? (
            <p id="po-number-error" role="alert" className="m-0 mt-1 text-[13px] text-error">
              {numberError}
            </p>
          ) : (
            showNumberHint && (
              <p id="po-number-hint" className="m-0 mt-1 text-[13px] text-dark-600">
                Nomor PO dari klien, wajib diisi sebelum PO Dalam Progres.
              </p>
            )
          )}
        </div>
        <div className={ui.field}>
          <label htmlFor="po-date" className={ui.fieldLabel}>
            Tanggal PO <span className="text-error">*</span>
          </label>
          <input
            id="po-date"
            type="date"
            value={poDate}
            onChange={(e) => {
              setDraftDate(e.target.value)
              setDateError("")
            }}
            disabled={detailsFrozen}
            aria-invalid={dateError !== "" || undefined}
            aria-describedby={
              detailsLocked ? "po-details-locked" : dateError ? "po-date-error" : undefined
            }
            className={`${ui.fieldInput} ${ui.disabledField}`}
          />
          {dateError && (
            <p id="po-date-error" role="alert" className="m-0 mt-1 text-[13px] text-error">
              {dateError}
            </p>
          )}
        </div>
        {detailsLocked && (
          <p id="po-details-locked" className="text-[13px] text-dark-600">
            Nomor dan tanggal PO tidak dapat diubah karena invoice sudah dikirim.
          </p>
        )}
      </div>

      <div>
        {rules.fileLocked ? (
          <p className="m-0 text-[13px] text-dark-600">
            Berkas PO tidak dapat diganti setelah PO dikirim atau dibatalkan.
          </p>
        ) : (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept={PO_DOC_ACCEPT}
              className="hidden"
              onChange={(e) => {
                handlePick(e.target.files?.[0])
                e.target.value = ""
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={`${ui.focusRing} flex w-full flex-col items-center justify-center gap-1 rounded-md border border-dashed border-control bg-white px-4 py-6 hover:bg-dark-50`}
            >
              <span className="text-sm font-semibold text-dark-900">
                {hasExistingFile ? "Pilih Berkas Pengganti (Opsional)" : "Pilih Berkas"}
              </span>
              <span className="text-[13px] text-dark-600">
                PDF, PNG, JPG, WEBP, XLS atau XLSX, paling besar 20 MB
              </span>
            </button>

            {file && (
              <div className="mt-3 flex items-center gap-3 rounded-md border border-dark-200 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="overflow-hidden text-ellipsis whitespace-nowrap text-sm font-semibold text-dark-900">
                    {file.name}
                  </div>
                  <div className="text-[13px] text-dark-600">{formattedSize}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setFile(null)}
                  aria-label="Batalkan pilihan berkas"
                  className={ui.iconAction}
                >
                  <svg
                    aria-hidden="true"
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  >
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
            )}
          </>
        )}

        {error && (
          <p role="alert" className={`${ui.alert} mt-3`}>
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}
