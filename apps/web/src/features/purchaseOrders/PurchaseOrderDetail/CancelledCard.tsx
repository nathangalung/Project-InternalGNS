import { downloadFile } from "@/lib/api-client"
import { toast } from "@/lib/toast"
import { linkAction, ui } from "@/lib/ui"
import type { PurchaseOrderRow } from "@/types/api"
import * as poApi from "../api"

// Berita acara and refund note kept.
export default function CancelledCard({
  po,
  canDownload,
}: {
  po: PurchaseOrderRow
  canDownload: boolean
}) {
  async function download() {
    try {
      const { downloadUrl, fileName } = await poApi.presignCancelDownload(po.id)
      await downloadFile(downloadUrl, fileName ?? "berita-acara")
    } catch {
      toast.error("Gagal mengunduh berita acara.")
    }
  }

  return (
    <section className={`${ui.panel} flex flex-col gap-3`} aria-label="Pembatalan PO">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className={ui.sectionTitle}>Pembatalan PO</h2>
        {canDownload && (
          <button type="button" className={linkAction} onClick={() => void download()}>
            Unduh Berita Acara
          </button>
        )}
      </div>
      <p className="m-0 whitespace-pre-line text-sm text-dark-900 [overflow-wrap:anywhere]">
        Catatan refund: {po.cancelRefundNote ?? "-"}
      </p>
    </section>
  )
}
