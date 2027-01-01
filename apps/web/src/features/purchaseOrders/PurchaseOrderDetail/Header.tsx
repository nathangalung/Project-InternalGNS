import EntityLink from "@/components/shared/EntityLink"
import LegacyNo from "@/components/shared/LegacyNo"
import NavTrail from "@/components/shared/NavTrail"
import { listCrumb } from "@/lib/nav-trail"
import { ui } from "@/lib/ui"
import { poCrumbLabel } from "../adapters"
import PoNumber from "../PoNumber"

// Opened without a trail.
const fallback = [listCrumb("/purchase-orders")]

type HeaderProps = {
  // None until entered
  poNumber?: string
  quotationId: number
  quotationNo: string
  poDate: string
  deliveryNoteNumber?: string
  // Delivery note first issued, if imported
  legacyDnNo?: string
  // Issued at DELIVERED
  invoiceNo?: string
  // Undefined once lines are locked
  onEdit?: () => void
  // Tooltip while onEdit is off
  editLockReason?: string
  onDownloadDeliveryNote?: () => void
  // Excel for the label printer
  onDownloadLabels: () => void
}

export default function Header({
  poNumber,
  quotationId,
  quotationNo,
  poDate,
  deliveryNoteNumber,
  legacyDnNo,
  invoiceNo,
  onEdit,
  editLockReason,
  onDownloadDeliveryNote,
  onDownloadLabels,
}: HeaderProps) {
  return (
    <>
      <NavTrail current={poCrumbLabel(poNumber, quotationNo)} fallback={fallback} />

      <div className={ui.detailHeader}>
        <div className={ui.detailHeaderLeft}>
          <div className="min-w-0">
            <h1 className={ui.detailTitle}>
              Purchase Order <PoNumber value={poNumber} />
            </h1>
            <div className={ui.metaRow}>
              <span className={ui.metaText}>Tanggal PO {poDate}</span>
              <span className={`${ui.metaText} [overflow-wrap:anywhere]`}>
                Dari Quotation{" "}
                <EntityLink kind="quotation" id={quotationId}>
                  {quotationNo}
                </EntityLink>
              </span>
              {deliveryNoteNumber && (
                <span className={`${ui.metaText} [overflow-wrap:anywhere]`}>
                  Surat Jalan {deliveryNoteNumber}
                </span>
              )}
              {legacyDnNo && <LegacyNo value={legacyDnNo} />}
              {invoiceNo && (
                <span className={`${ui.metaText} [overflow-wrap:anywhere]`}>
                  Invoice{" "}
                  <EntityLink kind="invoice" quotationId={quotationId}>
                    {invoiceNo}
                  </EntityLink>
                </span>
              )}
            </div>
          </div>
        </div>
        <div className={ui.detailActions}>
          {/* Read-only role gets no button */}
          {(onEdit || editLockReason) && (
            <button
              type="button"
              className={ui.btnOutline}
              onClick={onEdit}
              disabled={!onEdit}
              title={onEdit ? undefined : editLockReason}
            >
              <svg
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
              Ubah
            </button>
          )}
          <button type="button" className={ui.btnOutline} onClick={onDownloadLabels}>
            Unduh Label
          </button>
          <button
            type="button"
            className={ui.btnOutline}
            onClick={onDownloadDeliveryNote}
            disabled={!onDownloadDeliveryNote}
            title={
              !onDownloadDeliveryNote
                ? "Surat Jalan tersedia setelah status Dalam Progres"
                : deliveryNoteNumber
                  ? undefined
                  : "Nomor Surat Jalan terbit saat pertama kali diunduh"
            }
          >
            <svg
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
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            Unduh Surat Jalan
          </button>
        </div>
      </div>
    </>
  )
}
