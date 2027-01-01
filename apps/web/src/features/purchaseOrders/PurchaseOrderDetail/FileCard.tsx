import { formatDateTime } from "@/lib/format"
import { btnRemove, ui } from "@/lib/ui"

type FileCardProps = {
  fileName?: string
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

export default function FileCard({
  fileName,
  uploadedAt,
  fileLocked = false,
  onUpload,
  onDownload,
  onPreview,
  onRemove,
}: FileCardProps) {
  const hasFile = Boolean(fileName)

  return (
    <section
      aria-labelledby="po-file-title"
      className={`${ui.panel} flex flex-wrap items-center justify-between gap-x-6 gap-y-4`}
    >
      <div className="min-w-0 flex-[1_1_16rem]">
        <h2 id="po-file-title" className={ui.sectionTitle}>
          Berkas Purchase Order
        </h2>
        {hasFile ? (
          <>
            <p className="m-0 mt-1 text-sm text-dark-900 [overflow-wrap:anywhere]">{fileName}</p>
            {uploadedAt && (
              <p className="m-0 text-[13px] text-dark-600">Diunggah {formatDateTime(uploadedAt)}</p>
            )}
          </>
        ) : (
          <p className="m-0 mt-1 text-sm text-dark-600">Belum ada berkas PO yang diunggah</p>
        )}
      </div>
      <div className="flex flex-wrap gap-2.5 *:whitespace-nowrap max-sm:w-full max-sm:*:flex-1">
        {hasFile && onPreview && (
          <button type="button" onClick={onPreview} className={ui.btnOutline}>
            Lihat Berkas
          </button>
        )}
        {hasFile && onDownload && (
          <button type="button" onClick={onDownload} className={ui.btnOutline}>
            Unduh Berkas
          </button>
        )}
        {/* The upload moves a pending PO. */}
        {onUpload && (
          <button
            type="button"
            onClick={onUpload}
            className={hasFile || fileLocked ? ui.btnOutline : ui.btnPrimary}
          >
            {fileLocked ? "Ubah Detail" : hasFile ? "Ganti Berkas" : "Unggah Berkas"}
          </button>
        )}
        {hasFile && onRemove && (
          <button type="button" onClick={onRemove} className={btnRemove}>
            Hapus Berkas
          </button>
        )}
      </div>
    </section>
  )
}
