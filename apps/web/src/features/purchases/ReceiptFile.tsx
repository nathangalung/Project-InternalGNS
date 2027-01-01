import { useRef, useState } from "react"
import FilePreviewModal from "@/components/shared/FilePreviewModal"
import { downloadFile } from "@/lib/api-client"
import { fileNameFromKey } from "@/lib/file-preview"
import { toast } from "@/lib/toast"
import { linkAction, ui } from "@/lib/ui"
import type { PurchaseRow } from "@/types/api"
import { presignReceiptDownload } from "./api"
import { useReceiptUrl, useUploadReceipt } from "./hooks"

export const RECEIPT_ACCEPT = ".pdf,.jpg,.jpeg,.png"

// Nota file, view and upload.
export default function ReceiptFile({
  p,
  canWrite,
}: {
  p: Pick<PurchaseRow, "id" | "purchaseNo" | "receiptObjectKey">
  canWrite: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const upload = useUploadReceipt()
  const key = p.receiptObjectKey
  const address = useReceiptUrl(p.id, open && key ? key : null)
  const name = fileNameFromKey(key)

  async function download() {
    try {
      const { downloadUrl } = await presignReceiptDownload(p.id)
      await downloadFile(downloadUrl, name)
    } catch {
      toast.error("Gagal mengunduh berkas nota.")
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      {key ? (
        <button
          type="button"
          className={linkAction}
          aria-label={`Lihat berkas nota ${p.purchaseNo}`}
          onClick={() => setOpen(true)}
        >
          Lihat Berkas
        </button>
      ) : (
        !canWrite && <span>Belum ada berkas nota</span>
      )}
      {canWrite && (
        <>
          <input
            ref={input}
            type="file"
            className="hidden"
            accept={RECEIPT_ACCEPT}
            aria-label={`Pilih berkas nota ${p.purchaseNo}`}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) upload.mutate({ id: p.id, file })
              e.target.value = ""
            }}
          />
          <button
            type="button"
            className={`${linkAction} ${ui.disabledField}`}
            aria-label={`${key ? "Ganti" : "Unggah"} berkas nota ${p.purchaseNo}`}
            disabled={upload.isPending}
            onClick={() => input.current?.click()}
          >
            {upload.isPending ? "Mengunggah..." : key ? "Ganti" : "Unggah Nota"}
          </button>
        </>
      )}
      {open && key && (
        <FilePreviewModal
          title={`Berkas Nota ${p.purchaseNo}`}
          fileName={name}
          address={address}
          onDownload={() => void download()}
          onClose={() => setOpen(false)}
        />
      )}
    </span>
  )
}
