import { downloadFile } from "@/lib/api-client"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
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
      await downloadFile(downloadUrl, fileName ?? "cancellation-report")
    } catch {
      toast.error("Gagal mengunduh berita acara.")
    }
  }

  if (!canDownload && !po.cancelRefundNote) return null
  return (
    <section
      className={`${ui.panel} flex flex-wrap items-center justify-between gap-x-6 gap-y-3`}
      aria-label="Pembatalan PO"
    >
      <div className="min-w-0 flex-[1_1_16rem]">
        <h2 className={ui.sectionTitle}>Pembatalan PO</h2>
        {po.cancelRefundNote && (
          <p className="m-0 mt-1 whitespace-pre-line text-sm text-dark-900 [overflow-wrap:anywhere]">
            Catatan uang kembali: {po.cancelRefundNote}
          </p>
        )}
      </div>
      {canDownload && (
        <button type="button" className={ui.btnOutline} onClick={() => void download()}>
          Unduh Berita Acara
        </button>
      )}
    </section>
  )
}
