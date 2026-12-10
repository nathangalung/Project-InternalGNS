import { JAKARTA_TZ } from "@/lib/date-range"
import { btnRemove, ui } from "@/lib/ui"

type FileCardProps = {
  fileName?: string
  fileSize?: number
  uploadedAt?: string
  // Delivered or cancelled, details only
  fileLocked?: boolean
  // Undefined when nothing is editable
  onUpload?: () => void
  // Undefined for a role kept from the file
  onDownload?: () => void
  // PDF or photo, spreadsheet only downloads
  onPreview?: () => void
  // Only while PENDING or UPLOADED
  onRemove?: () => void
}

function formatSize(bytes?: number): string {
  if (!bytes) return ""
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

function formatUploadedAt(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: JAKARTA_TZ,
  })
}

export default function FileCard({
  fileName,
  fileSize,
  uploadedAt,
  fileLocked = false,
  onUpload,
  onDownload,
  onPreview,
  onRemove,
}: FileCardProps) {
  const hasFile = Boolean(fileName)

  return (
    <div>
      <h2 className="mb-3 text-base font-bold leading-6 tracking-tight text-dark-900">
        Berkas Purchase Order
      </h2>
      <div className="flex flex-wrap items-center gap-4 rounded-lg border border-[rgba(204,195,216,0.2)] bg-white px-6 py-5 max-sm:px-4">
        <div
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-lg ${
            hasFile ? "bg-[rgba(99,14,212,0.12)]" : "bg-dark-100"
          }`}
        >
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke={hasFile ? "#630ED4" : "#94A3B8"}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
          </svg>
        </div>
        <div className="min-w-0 flex-1">
          <div
            className={`overflow-hidden text-ellipsis whitespace-nowrap text-sm font-bold ${
              hasFile ? "not-italic text-[#111827]" : "italic text-dark-400"
            }`}
          >
            {hasFile ? fileName : "Belum ada berkas PO yang diunggah"}
          </div>
          {hasFile && (
            <div className="mt-1 text-xs text-[#6B7280]">
              {formatSize(fileSize)}
              {uploadedAt && <> &middot; Diunggah {formatUploadedAt(uploadedAt)}</>}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2.5 *:whitespace-nowrap max-sm:w-full max-sm:*:flex-1">
          {onUpload && fileLocked && (
            <button type="button" onClick={onUpload} className={`${ui.btnOutline} min-w-[120px]`}>
              <svg
                className="shrink-0"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
              </svg>
              Ubah Detail
            </button>
          )}
          {onUpload && !fileLocked && (
            <button type="button" onClick={onUpload} className={`${ui.btnOutline} min-w-[120px]`}>
              <svg
                className="shrink-0"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
              {hasFile ? "Ganti Berkas" : "Unggah Berkas"}
            </button>
          )}
          {hasFile && onRemove && (
            <button type="button" onClick={onRemove} className={btnRemove}>
              Hapus Berkas
            </button>
          )}
          {hasFile && onPreview && (
            <button type="button" onClick={onPreview} className={`${ui.btnOutline} min-w-[120px]`}>
              <svg
                className="shrink-0"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              Lihat Berkas
            </button>
          )}
          {hasFile && onDownload && (
            <button type="button" onClick={onDownload} className={`${ui.btnPrimary} min-w-[120px]`}>
              <svg
                className="shrink-0"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="#fff"
                stroke="#fff"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              Unduh Berkas
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
