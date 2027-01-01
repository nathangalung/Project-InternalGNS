import { useState } from "react"
import LoadError from "@/components/shared/LoadError"
import Modal from "@/components/shared/Modal"
import PageButtons from "@/components/shared/PageButtons"
import { formatDate, formatDateTime } from "@/lib/format"
import { ui } from "@/lib/ui"
import { deletedSummary, HISTORY_ACTION_LABEL, historyChanges } from "./entryHistory"
import { useCashHistory, useDeletedCashEntries } from "./hooks"

const muted = "text-sm text-dark-600"

// Riwayat inside the entry dialog.
export function CashHistory({ entryId }: { entryId: number }) {
  const { data, isPending, isError, isFetching, refetch } = useCashHistory(entryId)
  return (
    <div className={ui.modalSection}>
      <div className={ui.modalSectionHeading}>Riwayat</div>
      {isError ? (
        <LoadError
          message="Gagal memuat riwayat."
          onRetry={() => void refetch()}
          retrying={isFetching}
        />
      ) : isPending ? (
        <p className={muted}>Memuat riwayat...</p>
      ) : data.length === 0 ? (
        <p className={muted}>Belum ada riwayat untuk catatan ini.</p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {data.map((h) => (
            <li key={h.id} className="text-sm text-dark-900">
              <span className="font-semibold">{HISTORY_ACTION_LABEL[h.action]}</span> oleh{" "}
              {h.changedByName}, {formatDateTime(h.changedAt)}
              {historyChanges(h).map((c) => (
                <p key={c} className="m-0 mt-0.5 text-[13px] text-dark-500">
                  {c}
                </p>
              ))}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

const PER_PAGE = 10

// Deleted entries, newest first, heads only.
export function DeletedCashEntries({ onClose }: { onClose: () => void }) {
  const [page, setPage] = useState(1)
  const { data, isPending, isError, isFetching, refetch } = useDeletedCashEntries({
    limit: PER_PAGE,
    offset: (page - 1) * PER_PAGE,
  })
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PER_PAGE))
  return (
    <Modal
      title="Catatan Terhapus"
      onClose={onClose}
      className="max-w-[min(640px,92vw)]!"
      footer={
        <button type="button" className={ui.modalCancel} onClick={onClose}>
          Tutup
        </button>
      }
    >
      <div className={ui.modalSection}>
        {isError ? (
          <LoadError
            message="Gagal memuat catatan terhapus."
            onRetry={() => void refetch()}
            retrying={isFetching}
          />
        ) : isPending ? (
          <p className={muted}>Memuat catatan terhapus...</p>
        ) : data.rows.length === 0 ? (
          <p className={muted}>Belum ada catatan kas yang dihapus.</p>
        ) : (
          <ol className="m-0 flex list-none flex-col gap-3 p-0">
            {data.rows.map((h) => (
              <li key={h.id} className="text-sm text-dark-900">
                <span className="font-semibold">{deletedSummary(h.before)}</span>
                {h.before && <> pada {formatDate(h.before.entryDate)}</>}
                <p className="m-0 mt-0.5 break-words text-[13px] text-dark-500">
                  {h.before?.description}
                </p>
                <p className="m-0 mt-0.5 text-[13px] text-dark-500">
                  Dihapus oleh {h.changedByName}, {formatDateTime(h.changedAt)}
                </p>
              </li>
            ))}
          </ol>
        )}
        {pages > 1 && (
          <div className="mt-4 flex justify-center">
            <PageButtons currentPage={page} totalPages={pages} onPage={setPage} />
          </div>
        )}
      </div>
    </Modal>
  )
}
