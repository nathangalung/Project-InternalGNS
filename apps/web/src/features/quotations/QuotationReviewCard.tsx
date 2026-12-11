import { useState } from "react"
import Modal from "@/components/shared/Modal"
import {
  useDeleteQuotationRequest,
  useQuotationRequests,
  useUpsertQuotationRequest,
} from "@/features/quotations/hooks"
import { errorMessage, isVersionConflict } from "@/lib/errors"
import { impaCodeError, impaLabel, normalizeImpa } from "@/lib/impa"
import { keepLines, oneLine } from "@/lib/one-line"
import { ui } from "@/lib/ui"
import type {
  QuotationItemRequestRow,
  QuotationMatchStatus,
  QuotationRequestSource,
} from "@/types/api"

interface QuotationReviewCardProps {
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
    requestText: oneLine(r.requestText),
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

const draftInput = "rounded-[4px] border border-[#E5E7EB] p-1.5 text-xs"

const STATUS_COLOR: Record<QuotationMatchStatus, string> = {
  pending: "bg-[rgba(245,158,11,0.1)] text-[#B45309]",
  matched: "bg-[rgba(16,185,129,0.1)] text-[#059669]",
  substituted: "bg-[rgba(59,130,246,0.1)] text-[#1D4ED8]",
  unavailable: "bg-[rgba(239,68,68,0.1)] text-[#DC2626]",
}

export default function QuotationReviewCard({ quotationId }: QuotationReviewCardProps) {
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
      setErrMsg("Nama/Deskripsi permintaan wajib diisi.")
      return
    }
    if (draft.lineNo <= 0) {
      setErrMsg("Nomor baris harus > 0.")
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
    <div className="mb-4">
      <div
        className={`flex items-center justify-between border border-[rgba(204,195,216,0.2)] bg-white px-5 py-3 ${
          expanded ? "rounded-t-lg border-b-[rgba(204,195,216,0.15)]" : "rounded-lg"
        }`}
      >
        <div className="flex items-center gap-3">
          <span className="text-[13px] font-bold uppercase tracking-[0.4px] text-[#4A4455]">
            Permintaan Klien Awal
          </span>
          <span className="text-xs text-[#6B7280]">({rows.length} permintaan)</span>
        </div>
        <div className="flex items-center gap-3">
          {expanded && (
            <button
              type="button"
              onClick={startCreate}
              className="rounded-sm border border-primary-700 bg-white px-3 py-1.5 text-xs font-semibold text-primary-700"
            >
              + Tambah Permintaan
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            className="flex items-center gap-[5px] rounded-sm border border-[rgba(204,195,216,0.5)] px-2.5 py-[5px] text-xs font-medium text-[#6B7280]"
          >
            {expanded ? "Sembunyikan" : "Tampilkan"}
            <svg
              aria-hidden="true"
              width="10"
              height="6"
              viewBox="0 0 10 6"
              fill="none"
              className={expanded ? "" : "rotate-180"}
            >
              <path
                d="M1 5L5 1L9 5"
                stroke="#6B7280"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </div>

      {expanded && (
        <div className="rounded-b-lg border border-t-0 border-[rgba(204,195,216,0.2)] bg-white p-4">
          {errMsg && (
            <div className="mb-2.5 rounded-sm border border-[rgba(239,68,68,0.2)] bg-[rgba(239,68,68,0.08)] px-3 py-2 text-xs text-[#DC2626]">
              {errMsg}
            </div>
          )}

          {requestsQuery.isLoading && (
            <div className="p-4 text-center text-[13px] text-[#9CA3AF]">Memuat permintaan…</div>
          )}

          {!requestsQuery.isLoading && rows.length === 0 && draft === null && (
            <div className="p-4 text-center text-[13px] text-[#9CA3AF]">
              Belum ada permintaan klien. Klik "+ Tambah Permintaan" untuk mulai.
            </div>
          )}

          {rows.length > 0 && (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E5E7EB] text-left text-[#6B7280]">
                  <th className="p-2">#</th>
                  <th className="p-2">Deskripsi</th>
                  <th className="p-2">IMPA</th>
                  <th className="p-2">Jumlah</th>
                  <th className="p-2">Satuan</th>
                  <th className="p-2">Status</th>
                  <th className="p-2 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  return (
                    <tr key={r.id} className="border-b border-[#F3F4F6]">
                      <td className="p-2 font-semibold">{r.lineNo}</td>
                      <td className="p-2">{r.requestText}</td>
                      <td className="p-2 text-[#6B7280]">{impaLabel(r.requestImpa)}</td>
                      <td className="p-2">{r.requestedQty ?? "-"}</td>
                      <td className="p-2 text-[#6B7280]">{r.requestedUom ?? "-"}</td>
                      <td className="p-2">
                        <select
                          value={r.matchStatus}
                          onChange={(e) => changeStatus(r, e.target.value as QuotationMatchStatus)}
                          aria-label={`Status baris ${r.lineNo}`}
                          className={`rounded-[4px] border border-[#E5E7EB] px-2 py-1 text-[11px] font-semibold ${STATUS_COLOR[r.matchStatus]}`}
                        >
                          {(Object.keys(STATUS_LABEL) as QuotationMatchStatus[]).map((s) => (
                            <option key={s} value={s}>
                              {STATUS_LABEL[s]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2 text-right">
                        <button
                          type="button"
                          onClick={() => startEdit(r)}
                          className="mr-2 text-xs text-primary-700"
                        >
                          Ubah
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDelete(r.id)}
                          className="text-xs text-error"
                        >
                          Hapus
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}

          {draft && (
            <div className="mt-3 rounded-md border border-[#E5E7EB] bg-[#F9FAFB] p-3">
              <div className="grid grid-cols-[60px_1fr_1fr] gap-2">
                <input
                  type="number"
                  min={1}
                  value={draft.lineNo}
                  onChange={(e) => setDraft({ ...draft, lineNo: Number(e.target.value) || 1 })}
                  placeholder="#"
                  aria-label="Nomor baris"
                  className={draftInput}
                />
                <input
                  value={draft.requestText}
                  onChange={(e) => setDraft({ ...draft, requestText: e.target.value })}
                  placeholder="Deskripsi (wajib)"
                  aria-label="Deskripsi permintaan"
                  className={draftInput}
                />
                <input
                  value={draft.requestImpa}
                  onChange={(e) => setDraft({ ...draft, requestImpa: e.target.value })}
                  placeholder="IMPA"
                  aria-label="Kode IMPA"
                  className={draftInput}
                />
              </div>
              <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2">
                <input
                  value={draft.requestedQty}
                  onChange={(e) => setDraft({ ...draft, requestedQty: e.target.value })}
                  placeholder="Jumlah"
                  aria-label="Jumlah diminta"
                  className={draftInput}
                />
                <input
                  value={draft.requestedUom}
                  onChange={(e) => setDraft({ ...draft, requestedUom: e.target.value })}
                  placeholder="Satuan"
                  aria-label="Satuan diminta"
                  className={draftInput}
                />
                <select
                  value={draft.matchStatus}
                  onChange={(e) =>
                    setDraft({ ...draft, matchStatus: e.target.value as QuotationMatchStatus })
                  }
                  aria-label="Status kecocokan"
                  className={draftInput}
                >
                  {(Object.keys(STATUS_LABEL) as QuotationMatchStatus[]).map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </div>
              <input
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                placeholder="Catatan (opsional)"
                aria-label="Catatan"
                className={`${draftInput} mt-2 box-border w-full`}
              />
              <div className="mt-2.5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  className="rounded-sm border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs text-[#4A4455]"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={submitDraft}
                  disabled={upsert.isPending}
                  className="rounded-sm bg-primary-700 px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-wait disabled:opacity-70"
                >
                  {upsert.isPending ? "Menyimpan…" : "Simpan"}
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
          <p className="m-0 text-sm leading-6 text-[#4A4455]">
            Permintaan ini dihapus dari daftar review dan tidak dapat dikembalikan.
          </p>
        </Modal>
      )}
    </div>
  )
}
