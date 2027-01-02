import { useState } from "react"
import EntityLink from "@/components/shared/EntityLink"
import HistoryTimeline from "@/components/shared/HistoryTimeline"
import { useMe } from "@/features/auth/hooks"
import StoreLinkModal from "@/features/items/StoreLinkModal"
import { downloadQuotationPdf } from "@/features/quotations/hooks"
import LineProblemList from "@/features/quotations/LineProblemList"
import { anyUnchecked, type BelowCost, type LineProblem } from "@/features/quotations/lines"
import type { ProductRow, QuotationView } from "@/features/quotations/types"
import { canWriteCatalog, exportsQuotation, managesPOs, writesQuotation } from "@/lib/rbac"
import { ui } from "@/lib/ui"
import type { QuotationTransition } from "@/types/api"
import { isEditable, quotationStatusFromLabel, splitTransitions, statusHint } from "../status"
import ClientSummaryCard from "./ClientSummaryCard"
import ContactModal from "./ContactModal"
import CostBreakdown from "./CostBreakdown"
import Header from "./Header"
import { totalLineProfit } from "./lineProfit"
import ProductTable from "./ProductTable"
import ReviseModal from "./ReviseModal"
import RevisionHistoryCard from "./RevisionHistoryCard"
import ShippingSummary from "./ShippingSummary"
import StatusBar from "./StatusBar"
import TransitionModal from "./TransitionModal"

type QuotationDetailProps = {
  quotationNo: string
  // Number first issued, if imported
  legacyNo?: string
  quotation: QuotationView
  // Server moves for the saved status
  transitions: QuotationTransition[]
  canRevise: boolean
  // The chosen narahubung
  contactId?: number
  // Version shown, sent with every move
  rowVersion: number
  // Lines sold under harga beli
  belowCost?: BelowCost[]
  // Lines the send refuses
  gaps?: LineProblem[]
  // Editor, at a line
  onEdit: (lineId?: number) => void
}

// Quotation detail orchestrator.
export default function QuotationDetail({
  quotationNo,
  legacyNo,
  quotation: q,
  transitions,
  canRevise,
  contactId,
  rowVersion,
  belowCost,
  gaps = [],
  onEdit,
}: QuotationDetailProps) {
  const { data: me } = useMe()
  const [picked, setPicked] = useState<QuotationTransition | null>(null)
  const [revising, setRevising] = useState(false)
  const [linkRow, setLinkRow] = useState<ProductRow | null>(null)

  const id = Number(q.id)
  const status = quotationStatusFromLabel(q.status)
  const { moves, cancel } = splitTransitions(transitions)
  const readerMoves = transitions.length > 0 || canRevise
  // Only the ATTN, PO keeps its own.
  const canChangeContact = status === "accepted" && q.clientId !== undefined && managesPOs(me?.role)
  const [changingContact, setChangingContact] = useState(false)
  // A sent quotation moves by revision.
  const clientNote =
    status === "sent" && writesQuotation(me?.role)
      ? "Klien tidak dapat diganti setelah quotation dikirim. Buat revisi lalu ganti kliennya di draf revisi."
      : undefined

  const totalShip = q.shipping.unitPrice

  return (
    <div className={ui.pageContent}>
      <Header
        quotationId={quotationNo}
        legacyNo={legacyNo}
        createdAt={q.createdAt}
        onEdit={isEditable(status) && writesQuotation(me?.role) ? () => onEdit() : undefined}
        onDownload={
          exportsQuotation(me?.role) ? () => downloadQuotationPdf(id, quotationNo) : undefined
        }
      />
      <StatusBar
        status={q.status}
        hint={
          status === "accepted" ? (
            <>
              {statusHint(status, readerMoves)}{" "}
              <EntityLink kind="purchaseOrder" quotationId={id}>
                Lihat PO
              </EntityLink>
            </>
          ) : (
            statusHint(status, readerMoves)
          )
        }
        moves={moves}
        cancel={cancel}
        canRevise={canRevise}
        onPick={setPicked}
        onRevise={() => setRevising(true)}
      />
      {/* What blocks Dikirim */}
      {isEditable(status) && writesQuotation(me?.role) && gaps.length > 0 && (
        <div
          role="status"
          className="rounded-lg border border-warning/40 bg-warning/6 px-5 py-4 text-accent-800"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm font-medium">
              {anyUnchecked(gaps)
                ? `Ada ${gaps.length} produk belum siap dikirim. Lengkapi yang kurang dan tandai Sudah Dicek sebelum quotation dikirim.`
                : `Ada ${gaps.length} produk belum lengkap. Isi yang kurang sebelum quotation dikirim.`}
            </span>
            <button type="button" onClick={() => onEdit(gaps[0].id)} className={ui.btnOutline}>
              Lengkapi Sekarang
            </button>
          </div>
          <LineProblemList lines={gaps} onOpen={(line) => onEdit(line.id)} />
        </div>
      )}
      <ClientSummaryCard
        clientName={q.client}
        clientId={q.clientId}
        clientCard={q.clientCard}
        onChangeContact={canChangeContact ? () => setChangingContact(true) : undefined}
        clientNote={clientNote}
      />
      {q.shipping.name !== "" && (
        <ShippingSummary shipping={q.shipping} showPrice={q.seesSelling} />
      )}
      <ProductTable
        products={q.products}
        showVendor
        topPager
        showPrices={q.seesSelling}
        onEditStoreLink={canWriteCatalog(me?.role) ? setLinkRow : undefined}
      />
      <div className="flex flex-col gap-5 lg:flex-row-reverse lg:items-start">
        {q.seesSelling && (
          <div className="w-full lg:max-w-md">
            <CostBreakdown
              hasProducts={q.products.length > 0}
              total={q.subtotal + q.totalDiscount}
              discounts={q.discounts}
              subTotal={q.subtotal}
              otherTaxBase={q.otherTaxBase}
              ppn12={q.ppnAmount}
              withPPN={q.ppnEnabled}
              shippingPpn={q.shippingPpn}
              shipping={totalShip}
              totalProfit={totalLineProfit(q.products)}
              grandTotal={q.grandTotal}
            />
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-5">
          <HistoryTimeline title="Riwayat Status" entries={q.history} />
          <RevisionHistoryCard quotationId={id} />
        </div>
      </div>

      {picked && (
        <TransitionModal
          quotationId={id}
          rowVersion={rowVersion}
          current={q.status}
          transition={picked}
          belowCost={belowCost}
          onClose={() => setPicked(null)}
        />
      )}
      {revising && (
        <ReviseModal
          quotationId={id}
          version={q.version}
          rowVersion={rowVersion}
          onClose={() => setRevising(false)}
        />
      )}
      {changingContact && q.clientId !== undefined && (
        <ContactModal
          quotationId={id}
          companyId={q.clientId}
          contactId={contactId}
          onClose={() => setChangingContact(false)}
        />
      )}
      {linkRow?.itemId !== undefined && linkRow.vendorId !== undefined && (
        <StoreLinkModal
          itemId={linkRow.itemId}
          vendorId={linkRow.vendorId}
          vendorName={linkRow.vendor ?? ""}
          current={linkRow.productUrl}
          onClose={() => setLinkRow(null)}
        />
      )}
    </div>
  )
}
