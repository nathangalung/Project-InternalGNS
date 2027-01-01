import Modal from "@/components/shared/Modal"
import { useObjectUrlState } from "@/hooks/useObjectUrl"
import { previewKind } from "@/lib/file-preview"
import { ui } from "@/lib/ui"

type FilePreviewModalProps = {
  title: string
  fileName: string
  // Presigned address, caller asks for it
  address: { data?: { downloadUrl: string }; isError: boolean }
  onDownload: () => void
  onClose: () => void
}

const frame = "h-[70vh] w-full rounded-md border border-dark-200 bg-dark-100"

// File inline, unmount revokes URL.
export default function FilePreviewModal({
  title,
  fileName,
  address,
  onDownload,
  onClose,
}: FilePreviewModalProps) {
  const kind = previewKind(fileName)
  const { url, failed } = useObjectUrlState(address.data?.downloadUrl)
  const loadFailed = failed || address.isError

  function body() {
    // No name yet, still loading
    if (kind === "none" && fileName) {
      return (
        <p className="m-0 text-sm text-dark-600">
          Pratinjau tidak tersedia untuk berkas ini. Unduh berkas untuk membukanya.
        </p>
      )
    }
    if (loadFailed) {
      return (
        <p role="alert" className="m-0 text-sm text-error">
          Gagal memuat berkas. Unduh berkas untuk membukanya.
        </p>
      )
    }
    if (!url) return <p className="m-0 text-sm text-dark-500">Memuat berkas...</p>
    if (kind === "image") {
      return (
        <img src={url} alt={fileName} className="mx-auto max-h-[70vh] max-w-full object-contain" />
      )
    }
    return <iframe src={url} title={fileName} className={frame} />
  }

  return (
    <Modal
      title={title}
      onClose={onClose}
      className="w-[min(1040px,94vw)] max-w-[94vw]"
      footer={
        <>
          <span className="min-w-0 flex-1 truncate text-sm text-dark-600" title={fileName}>
            {fileName}
          </span>
          <div className="flex flex-wrap gap-3 max-sm:w-full max-sm:*:flex-1">
            {kind === "pdf" && (
              <button
                type="button"
                className={ui.btnOutline}
                disabled={!url}
                onClick={() => window.open(url, "_blank", "noopener")}
              >
                Buka di Tab Baru
              </button>
            )}
            <button type="button" className={ui.btnPrimary} onClick={onDownload}>
              Unduh Berkas
            </button>
          </div>
        </>
      }
    >
      <div className="pb-2">{body()}</div>
    </Modal>
  )
}
