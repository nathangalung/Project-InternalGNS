import { useNavigate } from "@tanstack/react-router"
import { useEffect, useMemo, useRef, useState } from "react"
import StoredFileModal from "@/components/shared/StoredFileModal"
import { useMe } from "@/features/auth/hooks"
import PaymentsCard from "@/features/ledger/PaymentsCard"
import CompletenessModal from "@/features/purchaseOrders/PurchaseOrderDetail/CompletenessModal"
import { completenessIssues } from "@/features/purchaseOrders/PurchaseOrderDetail/poErrors"
import { filedLines } from "@/features/quotations/discount"
import ClientSummaryCard from "@/features/quotations/QuotationDetail/ClientSummaryCard"
import CostBreakdown from "@/features/quotations/QuotationDetail/CostBreakdown"
import { totalLineProfit } from "@/features/quotations/QuotationDetail/lineProfit"
import ProductTable from "@/features/quotations/QuotationDetail/ProductTable"
import ShippingSummary from "@/features/quotations/QuotationDetail/ShippingSummary"
import { useTrailState } from "@/hooks/useNavTrail"
import { downloadPdf } from "@/lib/api-client"
import { fileNameFromKey } from "@/lib/file-preview"
import { computeTaxBreakdown, formatRupiah, toNum } from "@/lib/format"
import { managesInvoices, managesPOs } from "@/lib/rbac"
import { ui } from "@/lib/ui"
import type { InvoiceDetail as InvoiceDetailView, PoCompletenessIssue } from "@/types/api"
import { invoiceItemsToProducts, invoiceItemsToShipping } from "../adapters"
import { runDownload, safeFileName } from "../download"
import {
  useCancelInvoice,
  useInvoiceItems,
  useReplaceInvoice,
  useSendInvoice,
  useUpdateInvoiceDates,
  useUploadInvoiceAttachment,
} from "../hooks"
import ActionModal, { type ActionModalKind } from "./ActionModal"
import DatesCard from "./DatesCard"
import DescriptionModal from "./DescriptionModal"
import { datesLocked, toInputDate } from "./dates"
import { descriptionsEditable } from "./description"
import FileCard from "./FileCard"
import Header from "./Header"
import HistoryCard from "./HistoryCard"
import { historyItems } from "./history"
import RecipientModal from "./RecipientModal"
import RoundingModal from "./RoundingModal"
import { clientCardOf } from "./recipient"
import StatusBar from "./StatusBar"
import { invoiceActions, invoiceDisplayStatus } from "./statusActions"

type InvoiceDetailProps = {
  inv: InvoiceDetailView
}

// Invoice read model only, for finance.
export default function InvoiceDetail({ inv }: InvoiceDetailProps) {
  const navigate = useNavigate()
  const trail = useTrailState()
  const { data: invItems } = useInvoiceItems(inv.id)
  const uploadAttachment = useUploadInvoiceAttachment()
  const sendInvoice = useSendInvoice()
  const cancelInvoice = useCancelInvoice()
  const replaceInvoice = useReplaceInvoice()
  const updateDates = useUpdateInvoiceDates()
  const attachmentInputRef = useRef<HTMLInputElement>(null)
  const role = useMe().data?.role
  // Finance input records payment only
  const manages = managesInvoices(role)
  // PO gaps that stopped the Pengganti
  const [gate, setGate] = useState<PoCompletenessIssue[] | null>(null)
  const [modal, setModal] = useState<ActionModalKind | null>(null)
  const [showDescriptions, setShowDescriptions] = useState(false)
  const [rounding, setRounding] = useState(false)
  const [viewing, setViewing] = useState<{ title: string; path: string } | null>(null)
  // Paid or cancelled keeps its total.
  const totalEditable = manages && !datesLocked(inv.status)
  const [changingRecipient, setChangingRecipient] = useState(false)
  // Who to write to, until cancelled.
  const recipientEditable = manages && inv.status !== "cancelled"

  const status = invoiceDisplayStatus(inv)
  const actions = useMemo(() => invoiceActions(inv.allowedTransitions), [inv.allowedTransitions])
  const history = useMemo(() => historyItems(inv), [inv])
  const products = useMemo(() => invoiceItemsToProducts(invItems), [invItems])
  // Profit needs real cost data.
  const hasCost = useMemo(() => (invItems ?? []).some((it) => toNum(it.costPrice) > 0), [invItems])
  const shipping = useMemo(() => invoiceItemsToShipping(invItems), [invItems])
  // A refetch can withdraw the step.
  const offered = modal === "replace" ? inv.canReplace : actions.some((a) => a.kind === modal)
  useEffect(() => {
    if (modal && !offered) setModal(null)
  }, [modal, offered])
  const busy = sendInvoice.isPending || cancelInvoice.isPending || replaceInvoice.isPending

  // PPN and grand total as stored.
  const productTotal = products.reduce((s, p) => s + p.qty * p.unitPrice, 0)
  const totalProfit = totalLineProfit(products)
  const totalShip = shipping.unitPrice
  // Snapshot discount lands on stored DPP.
  const totalDiscount = toNum(inv.totalDiscount)
  const total = productTotal + totalShip
  const subTotal = total - totalDiscount
  const fallback = inv.shippingPpn
    ? computeTaxBreakdown([productTotal - totalDiscount, totalShip], inv.ppnEnabled)
    : computeTaxBreakdown([productTotal - totalDiscount], inv.ppnEnabled, totalShip)
  const otherTaxBase = toNum(inv.otherTaxBase) || fallback.otherTaxBase
  const ppn12 = toNum(inv.ppnAmount) || fallback.ppnAmount
  const grandTotal = toNum(inv.total) || fallback.grandTotal

  // Show the invoice now current.
  function showNewest(quotationId: number) {
    void navigate({
      to: "/invoices/$id",
      params: { id: String(quotationId) },
      search: {},
      state: trail,
    })
  }

  async function confirmAction(note: string) {
    if (modal === "send") await sendInvoice.mutateAsync(inv.id)
    if (modal === "cancel") await cancelInvoice.mutateAsync({ id: inv.id, note })
    if (modal === "replace") {
      try {
        const next = await replaceInvoice.mutateAsync(inv.id)
        showNewest(next.quotationId)
      } catch (err) {
        const found = completenessIssues(err)
        if (!found) throw err
        setModal(null)
        setGate(found)
      }
    }
  }

  function downloadInvoicePdf() {
    return downloadPdf(`/invoices/${inv.id}/pdf`, `${safeFileName(inv.invoiceNo)}.pdf`)
  }

  // Heads type descriptions first.
  function startPdf() {
    if (manages && descriptionsEditable(inv.status) && invItems) setShowDescriptions(true)
    else void runDownload(downloadInvoicePdf, "Gagal mengunduh PDF invoice.")
  }

  return (
    <div className={ui.pageContent}>
      <Header inv={inv} onDownloadPdf={startPdf} />
      <StatusBar
        inv={inv}
        status={status}
        actions={actions}
        busy={busy}
        onAction={(kind) => setModal(kind)}
      />
      {inv.status !== "draft" && (
        <PaymentsCard
          side="receivables"
          doc={{
            id: inv.id,
            no: inv.invoiceNo,
            party: inv.companyName,
            total: inv.total ?? "0",
            rowVersion: inv.rowVersion,
            since: toInputDate(inv.invoiceDate),
          }}
          payable={inv.status !== "paid"}
          cancelled={inv.status === "cancelled"}
        />
      )}
      <DatesCard
        key={`${inv.id}-${inv.rowVersion}`}
        inv={inv}
        readOnly={!manages}
        pending={updateDates.isPending}
        onSave={async (input) => {
          await updateDates.mutateAsync({ id: inv.id, input, rowVersion: inv.rowVersion })
        }}
      />
      <ClientSummaryCard
        clientName={inv.companyName}
        clientId={inv.companyClientId}
        clientCard={clientCardOf(inv)}
        // Its row carries the address.
        contactLabel="Penerima"
        onChangeContact={recipientEditable ? () => setChangingRecipient(true) : undefined}
      />
      {(totalShip > 0 || shipping.address) && (
        <ShippingSummary shipping={shipping} showPrice={totalShip > 0} showDays={false} />
      )}
      <ProductTable products={products} showProfit={hasCost} showRequest={false} />
      {toNum(inv.unbilledDelivery) > 0 && (
        <p
          role="note"
          className="m-0 rounded-lg border border-warning/40 bg-warning/6 px-5 py-3.5 text-sm text-accent-800"
        >
          Biaya pengiriman {formatRupiah(inv.unbilledDelivery)} di PO tidak ikut ditagih di invoice
          ini. Tagih lewat quotation jasa pengiriman tersendiri.
        </p>
      )}
      <div className="flex flex-col gap-5 lg:flex-row-reverse lg:items-start">
        <div className="w-full lg:max-w-md">
          <CostBreakdown
            hasProducts={products.length > 0}
            total={total}
            discounts={filedLines(toNum(inv.discountPct), totalDiscount, inv.discountSteps)}
            subTotal={subTotal}
            otherTaxBase={otherTaxBase}
            ppn12={ppn12}
            withPPN={inv.ppnEnabled}
            shippingPpn={inv.shippingPpn}
            shipping={totalShip}
            totalProfit={totalProfit}
            showProfit={hasCost}
            grandTotal={grandTotal}
            rounding={toNum(inv.rounding)}
            onAdjust={totalEditable ? () => setRounding(true) : undefined}
          />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-5">
          <input
            ref={attachmentInputRef}
            type="file"
            className="hidden"
            aria-label="Pilih lampiran invoice"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) uploadAttachment.mutate({ id: inv.id, file })
              e.target.value = ""
            }}
          />
          <FileCard
            fileName={fileNameFromKey(inv.attachmentObjectKey)}
            onUpload={
              // Filed invoices keep their attachment.
              manages && !datesLocked(inv.status)
                ? () => attachmentInputRef.current?.click()
                : undefined
            }
            onView={() =>
              setViewing({
                title: "Lampiran Invoice",
                path: `/invoices/${inv.id}/attachment/download-url`,
              })
            }
          />
          <HistoryCard
            items={history}
            onViewProof={(historyId) =>
              setViewing({
                title: "Bukti Pembayaran",
                path: `/invoices/history/${historyId}/payment-proof/download-url`,
              })
            }
          />
        </div>
      </div>

      {viewing && <StoredFileModal {...viewing} onClose={() => setViewing(null)} />}

      {rounding && totalEditable && <RoundingModal inv={inv} onClose={() => setRounding(false)} />}

      {changingRecipient && recipientEditable && (
        <RecipientModal inv={inv} onClose={() => setChangingRecipient(false)} />
      )}

      {showDescriptions && invItems && (
        <DescriptionModal
          invoiceId={inv.id}
          rowVersion={inv.rowVersion}
          items={invItems}
          onDownload={downloadInvoicePdf}
          onClose={() => setShowDescriptions(false)}
        />
      )}

      {gate && (
        <CompletenessModal
          issues={gate}
          target="Pengganti"
          lead="Invoice pengganti ditagih dari data PO. Lengkapi data berikut, lalu terbitkan pengganti lagi."
          editsPo={managesPOs(role)}
          quotationId={inv.quotationId}
          onClose={() => setGate(null)}
        />
      )}

      {modal && offered && (
        <ActionModal
          kind={modal}
          invoiceNo={inv.invoiceNo}
          pending={busy}
          onClose={() => setModal(null)}
          onConfirm={confirmAction}
        />
      )}
    </div>
  )
}
