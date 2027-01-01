import EntityLink from "@/components/shared/EntityLink"
import LegacyNo from "@/components/shared/LegacyNo"
import NavTrail from "@/components/shared/NavTrail"
import { formatDate } from "@/lib/format"
import { listCrumb } from "@/lib/nav-trail"
import { ui } from "@/lib/ui"
import type { InvoiceDetail } from "@/types/api"

// Opened without a trail.
const fallback = [listCrumb("/invoices")]

type HeaderProps = {
  inv: InvoiceDetail
  onDownloadPdf: () => void
}

function DownloadIcon() {
  return (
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
  )
}

// Links fall back to text for finance.
export default function Header({ inv, onDownloadPdf }: HeaderProps) {
  return (
    <>
      <NavTrail current={`Invoice ${inv.invoiceNo}`} fallback={fallback} />

      <div className={ui.detailHeader}>
        <div className={ui.detailHeaderLeft}>
          <div className="min-w-0">
            <h1 className={ui.detailTitle}>
              Invoice <span className="inline-block">{inv.invoiceNo}</span>
            </h1>
            <div className={ui.metaRow}>
              <LegacyNo value={inv.legacyNo} />
              <span className={ui.metaText}>
                Dari Quotation{" "}
                <EntityLink kind="quotation" id={inv.quotationId}>
                  {inv.quotationNo}
                </EntityLink>
              </span>
              {inv.poNumber && (
                <span className={ui.metaText}>
                  No. PO{" "}
                  <EntityLink kind="purchaseOrder" quotationId={inv.quotationId}>
                    {inv.poNumber}
                  </EntityLink>
                </span>
              )}
              {inv.poDate && (
                <span className={ui.metaText}>Tanggal PO {formatDate(inv.poDate)}</span>
              )}
            </div>
          </div>
        </div>
        <div className={ui.detailActions}>
          <button type="button" className={ui.btnOutline} onClick={onDownloadPdf}>
            <DownloadIcon />
            Unduh PDF
          </button>
        </div>
      </div>
    </>
  )
}
