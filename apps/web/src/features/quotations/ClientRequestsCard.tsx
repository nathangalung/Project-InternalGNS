import { type ReactNode, useState } from "react"
import Modal from "@/components/shared/Modal"
import {
  useDeleteQuotationRequest,
  useQuotationRequests,
  useUpsertQuotationRequest,
} from "@/features/quotations/hooks"
import { errorMessage, isVersionConflict } from "@/lib/errors"
import { impaCodeError, impaLabel, normalizeImpa } from "@/lib/impa"
import { keepLines, singleLine } from "@/lib/single-line"
import { linkAction, ui } from "@/lib/ui"
import type {
  QuotationItemRequestRow,
  QuotationMatchStatus,
  QuotationRequestSource,
} from "@/types/api"

interface ClientRequestsCardProps {
  quotationId: number
}

interface DraftRow {
  id?: number
  // Version the edit started from
  rowVersion: number
  lineNo: number
  requestText: string
  // Stored text with its lines
  storedText?: string
  requestImpa: string
  requestedQty: string
  requestedUom: string
  matchStatus: QuotationMatchStatus
  sourceType: QuotationRequestSource
  notes: string
}

function emptyDraft(nextLineNo: number): DraftRow {
  return {
    rowVersion: 0,
    lineNo: nextLineNo,
    requestText: "",
    requestImpa: "",
    requestedQty: "",
    requestedUom: "",
    matchStatus: "pending",
    sourceType: "manual",
    notes: "",
  }
}

function rowToDraft(r: QuotationItemRequestRow): DraftRow {
  return {
    id: r.id,
    rowVersion: r.rowVersion,
    lineNo: r.lineNo,
    requestText: singleLine(r.requestText),
    storedText: r.requestText,
    requestImpa: r.requestImpa ?? "",
    requestedQty: r.requestedQty ?? "",
    requestedUom: r.requestedUom ?? "",
    matchStatus: r.matchStatus,
    sourceType: r.sourceType,
    notes: r.notes ?? "",
  }
}

const STATUS_LABEL: Record<QuotationMatchStatus, string> = {
  pending: "Belum Direview",
  matched: "Cocok",
  substituted: "Substitusi",
  unavailable: "Tidak Tersedia",
}

function DraftField({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: wraps its input
    <label className={ui.field}>
      <span className={ui.fieldLabel}>{label}</span>
      {children}
    </label>
  )
}

export default function ClientRequestsCard({ quotationId }: ClientRequestsCardProps) {
  const requestsQuery = useQuotationRequests(quotationId)
  const upsert = useUpsertQuotationRequest()
  const remove = useDeleteQuotationRequest()

  const [expanded, setExpanded] = useState(false)
  const [draft, setDraft] = useState<DraftRow | null>(null)
  const [errMsg, setErrMsg] = useState<string | null>(null)
  // Request waiting for delete confirmation
  const [pendingDelete, setPendingDelete] = useState<number | null>(null)

  const rows = requestsQuery.data ?? []
  const nextLineNo = rows.reduce((m, r) => Math.max(m, r.lineNo), 0) + 1

  function startCreate() {
    setErrMsg(null)
    setDraft(emptyDraft(nextLineNo))
  }

  function startEdit(r: QuotationItemRequestRow) {
    setErrMsg(null)
    setDraft(rowToDraft(r))
  }

  async function submitDraft() {
    if (!draft) return
    if (!draft.requestText.trim()) {
      setErrMsg("Deskripsi permintaan wajib diisi.")
      return
    }
    if (draft.lineNo <= 0) {
      setErrMsg("Nomor baris harus lebih dari 0.")
      return
    }
    const impaError = impaCodeError(draft.requestImpa)
    if (impaError) {
      setErrMsg(impaError)
      return
    }
    const base = {
      lineNo: draft.lineNo,
      requestText: keepLines(draft.requestText.trim(), draft.storedText),
      requestImpa: normalizeImpa(draft.requestImpa) || undefined,
      requestedQty: draft.requestedQty.trim() || undefined,
      requestedUom: draft.requestedUom.trim() || undefined,
      notes: draft.notes.trim() || undefined,
    }
    try {
      if (draft.id === undefined) {
        await upsert.mutateAsync({
          quotationId,
          input: {
            ...base,
            matchStatus: draft.matchStatus,
            sourceType: draft.sourceType,
          },
        })
      } else {
        await upsert.mutateAsync({
          quotationId,
          requestId: draft.id,
          rowVersion: draft.rowVersion,
          input: {
            ...base,
            matchStatus: draft.matchStatus,
            sourceType: draft.sourceType,
          },
        })
      }
      setDraft(null)
    } catch (e) {
      // Someone else saved, edit reloaded row.
      if (isVersionConflict(e)) setDraft(null)
      setErrMsg(errorMessage(e, "Gagal menyimpan permintaan."))
    }
  }

  async function confirmDelete() {
    const id = pendingDelete
    setPendingDelete(null)
    if (id === null) return
    try {
      await remove.mutateAsync({ quotationId, requestId: id })
    } catch (e) {
      setErrMsg(errorMessage(e, "Gagal menghapus permintaan."))
    }
  }

  async function changeStatus(r: QuotationItemRequestRow, next: QuotationMatchStatus) {
    if (next === r.matchStatus) return
    try {
      await upsert.mutateAsync({
        quotationId,
        requestId: r.id,
        rowVersion: r.rowVersion,
        input: {
          lineNo: r.lineNo,
          requestText: r.requestText,
          requestImpa: r.requestImpa,
          requestedQty: r.requestedQty,
          requestedUom: r.requestedUom,
          matchedItemId: r.matchedItemId,
          matchStatus: next,
          sourceType: r.sourceType,
          sourceRef: r.sourceRef,
          notes: r.notes,
        },
      })
    } catch (e) {
      setErrMsg(errorMessage(e, "Gagal menyimpan permintaan."))
    }
  }

  return (
    <section className="overflow-hidden rounded-lg border border-dark-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
        <h2 className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold text-dark-900">
          Permintaan Awal Klien
          <span className="text-[13px] font-normal text-dark-600">({rows.length} permintaan)</span>
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          {expanded && (
            <button type="button" onClick={startCreate} className={ui.btnOutline}>
              + Tambah Permintaan
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            aria-expanded={expanded}
            className={linkAction}
          >
            {expanded ? "Sembunyikan" : "Tampilkan"}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-dark-200">
          {errMsg && (
            <div role="alert" className="px-5 pt-4 text-sm text-error">
              {errMsg}
            </div>
          )}

          {requestsQuery.isLoading && (
            <p className="px-5 py-6 text-center text-sm text-dark-600">Memuat permintaan...</p>
          )}

          {!requestsQuery.isLoading && rows.length === 0 && draft === null && (
            <p className="px-5 py-6 text-center text-sm text-dark-600">
              Belum ada permintaan klien. Klik "+ Tambah Permintaan" untuk mulai.
            </p>
          )}

          {rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr className={ui.theadRow}>
                    <th className={ui.th}>No</th>
                    <th className={ui.th}>Deskripsi</th>
                    <th className={ui.th}>IMPA</th>
                    <th className={ui.th}>Jumlah</th>
                    <th className={ui.th}>Satuan</th>
                    <th className={ui.th}>Status</th>
                    <th className={ui.th}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className={ui.tr}>
                      <td className={ui.tdCenter}>{r.lineNo}</td>
                      <td className={`${ui.td} min-w-[14rem]`}>{r.requestText}</td>
                      <td className={ui.tdCenter}>{impaLabel(r.requestImpa)}</td>
                      <td className={ui.tdCenter}>{r.requestedQty ?? "-"}</td>
                      <td className={ui.tdCenter}>{r.requestedUom ?? "-"}</td>
                      <td className={ui.tdCenter}>
                        <select
                          value={r.matchStatus}
                          onChange={(e) => changeStatus(r, e.target.value as QuotationMatchStatus)}
                          aria-label={`Status baris ${r.lineNo}`}
                          className={`${ui.fieldInput} min-w-[10rem]`}
                        >
                          {(Object.keys(STATUS_LABEL) as QuotationMatchStatus[]).map((s) => (
                            <option key={s} value={s}>
                              {STATUS_LABEL[s]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className={ui.tdCenter}>
                        <div className="flex items-center justify-center gap-3">
                          <button type="button" onClick={() => startEdit(r)} className={linkAction}>
                            Ubah
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDelete(r.id)}
                            className={`rounded-sm text-sm font-semibold text-error ${ui.focusRing}`}
                          >
                            Hapus
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {draft && (
            <div className="border-t border-dark-200 p-5 first:border-t-0">
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-4">
                <DraftField label="Nomor baris">
                  <input
                    type="number"
                    min={1}
                    value={draft.lineNo}
                    onChange={(e) => setDraft({ ...draft, lineNo: Number(e.target.value) || 1 })}
                    className={ui.fieldInput}
                  />
                </DraftField>
                <DraftField label="Kode IMPA">
                  <input
                    value={draft.requestImpa}
                    onChange={(e) => setDraft({ ...draft, requestImpa: e.target.value })}
                    className={ui.fieldInput}
                  />
                </DraftField>
                <DraftField label="Jumlah diminta">
                  <input
                    value={draft.requestedQty}
                    onChange={(e) => setDraft({ ...draft, requestedQty: e.target.value })}
                    className={ui.fieldInput}
                  />
                </DraftField>
                <DraftField label="Satuan diminta">
                  <input
                    value={draft.requestedUom}
                    onChange={(e) => setDraft({ ...draft, requestedUom: e.target.value })}
                    className={ui.fieldInput}
                  />
                </DraftField>
                <DraftField label="Status kecocokan">
                  <select
                    value={draft.matchStatus}
                    onChange={(e) =>
                      setDraft({ ...draft, matchStatus: e.target.value as QuotationMatchStatus })
                    }
                    className={ui.fieldInput}
                  >
                    {(Object.keys(STATUS_LABEL) as QuotationMatchStatus[]).map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ))}
                  </select>
                </DraftField>
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <DraftField label="Deskripsi permintaan">
                  <input
                    value={draft.requestText}
                    onChange={(e) => setDraft({ ...draft, requestText: e.target.value })}
                    placeholder="Wajib diisi"
                    className={ui.fieldInput}
                  />
                </DraftField>
                <DraftField label="Catatan">
                  <input
                    value={draft.notes}
                    onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                    placeholder="Opsional"
                    className={ui.fieldInput}
                  />
                </DraftField>
              </div>
              <div className="mt-4 flex justify-end gap-2">
                <button type="button" onClick={() => setDraft(null)} className={ui.modalCancel}>
                  Batal
                </button>
                <button
                  type="button"
                  onClick={submitDraft}
                  disabled={upsert.isPending}
                  className={ui.btnPrimary}
                >
                  {upsert.isPending ? "Menyimpan..." : "Simpan"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {pendingDelete !== null && (
        <Modal
          title="Hapus Permintaan Ini?"
          onClose={() => setPendingDelete(null)}
          className="max-w-[min(440px,92vw)]!"
          footer={
            <>
              <button
                type="button"
                className={ui.modalCancel}
                onClick={() => setPendingDelete(null)}
              >
                Batal
              </button>
              <button type="button" className={ui.modalSubmit} onClick={confirmDelete}>
                Hapus Permintaan
              </button>
            </>
          }
        >
          <p className="m-0 text-sm leading-6 text-dark-600">
            Permintaan ini dihapus dari daftar review dan tidak dapat dikembalikan.
          </p>
        </Modal>
      )}
    </section>
  )
}
