import { useNavigate } from "@tanstack/react-router"
import { useEffect, useMemo, useRef, useState } from "react"
import { useMe } from "@/features/auth/hooks"
import { getCompanyInitials } from "@/features/clients/helpers"
import PaymentsCard from "@/features/ledger/PaymentsCard"
import CompletenessModal from "@/features/purchaseOrders/PurchaseOrderDetail/CompletenessModal"
import { completenessIssues } from "@/features/purchaseOrders/PurchaseOrderDetail/helpers"
import { filedLines } from "@/features/quotations/discount"
import ClientSummaryCard from "@/features/quotations/QuotationDetail/ClientSummaryCard"
import CostBreakdown from "@/features/quotations/QuotationDetail/CostBreakdown"
import { totalLineProfit } from "@/features/quotations/QuotationDetail/helpers"
import ProductTable from "@/features/quotations/QuotationDetail/ProductTable"
import ShippingTable from "@/features/quotations/QuotationDetail/ShippingTable"
import { useTrailState } from "@/hooks/useNavTrail"
import { downloadPdf, fetchObjectUrl } from "@/lib/api-client"
import { errorMessage } from "@/lib/errors"
import { fileNameFromKey } from "@/lib/file-preview"
import { computeTaxBreakdown, formatRupiah, toNum } from "@/lib/format"
import { managesInvoices, managesPOs } from "@/lib/rbac"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import type { InvoiceDetail as InvoiceDetailData, PoCompletenessIssue } from "@/types/api"
import { invoiceItemsToProducts, invoiceItemsToShipping } from "../adapters"
import * as invApi from "../api"
import { runDownload, safeFileName } from "../download"
import {
  useCancelInvoice,
  useInvoiceAttachmentDownloadUrl,
  useInvoiceItems,
  useReplaceInvoice,
  useSendInvoice,
  useUpdateInvoiceDates,
  useUploadInvoiceAttachment,
} from "../hooks"
import ActionModal, { type ActionModalKind } from "./ActionModal"
import DatesCard from "./DatesCard"
import DescriptionModal from "./DescriptionModal"
import { descriptionsEditable } from "./description"
import FileCard from "./FileCard"
import Header from "./Header"
import HistoryCard from "./HistoryCard"
import {
  clientInfoOf,
  datesLocked,
  historyItems,
  invoiceActions,
  invoiceDisplayStatus,
  toInputDate,
} from "./helpers"
import RecipientModal from "./RecipientModal"
import RoundingModal from "./RoundingModal"
import StatusBar from "./StatusBar"

type InvoiceDetailProps = {
  inv: InvoiceDetailData
}

// Open presigned file in tab.
async function openPresigned(downloadUrl: string): Promise<void> {
  const objectUrl = await fetchObjectUrl(downloadUrl)
  window.open(objectUrl, "_blank", "noopener,noreferrer")
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000)
}

// Invoice read model only, for finance.
export default function InvoiceDetail({ inv }: InvoiceDetailProps) {
  const navigate = useNavigate()
  const trail = useTrailState()
  const { data: invItems } = useInvoiceItems(inv.id)
  const uploadAttachment = useUploadInvoiceAttachment()
  const { data: attachmentDownload } = useInvoiceAttachmentDownloadUrl(
    inv.id,
    inv.attachmentObjectKey,
  )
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
  const totalProduk = products.reduce((s, p) => s + p.qty * p.hargaSatuan, 0)
  const totalProfit = totalLineProfit(products)
  const totalShip = shipping.hargaSatuan
  // Snapshot discount lands on stored DPP.
  const nominalDiskon = toNum(inv.totalDiscount)
  const total = totalProduk + totalShip
  const subTotal = total - nominalDiskon
  const fallback = inv.shippingPpn
    ? computeTaxBreakdown([totalProduk - nominalDiskon, totalShip], inv.ppnEnabled)
    : computeTaxBreakdown([totalProduk - nominalDiskon], inv.ppnEnabled, totalShip)
  const dppNilaiLain = toNum(inv.dppNilaiLain) || fallback.dppNilaiLain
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

  async function handleProofDownload() {
    try {
      const { downloadUrl } = await invApi.presignPaymentProofDownload(inv.id)
      await openPresigned(downloadUrl)
    } catch (err) {
      toast.error(errorMessage(err, "Gagal membuka bukti pembayaran."))
    }
  }

  async function handleAttachmentDownload() {
    if (!attachmentDownload?.downloadUrl) return
    try {
      await openPresigned(attachmentDownload.downloadUrl)
    } catch (err) {
      toast.error(errorMessage(err, "Gagal membuka lampiran."))
    }
  }

  return (
    <div className={ui.pageContent}>
      <Header inv={inv} status={status} onDownloadPdf={startPdf} />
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
        onDownload={() => void handleAttachmentDownload()}
      />
      <ClientSummaryCard
        clientName={inv.companyName}
        clientId={inv.companyClientId}
        clientInitials={getCompanyInitials(inv.companyName)}
        clientInfo={clientInfoOf(inv)}
        shippingAlamat={shipping.alamat || undefined}
        contactLabel="Penerima"
        onChangeContact={recipientEditable ? () => setChangingRecipient(true) : undefined}
      />
      {toNum(inv.unbilledDelivery) > 0 && (
        <p role="note" className="m-0 rounded-md bg-[#FEF3C7] p-4 text-sm text-[#92400E]">
          Biaya pengiriman {formatRupiah(inv.unbilledDelivery)} di PO tidak ikut ditagih di invoice
          ini. Tagih lewat quotation jasa pengiriman tersendiri.
        </p>
      )}
      {totalShip > 0 && <ShippingTable shipping={shipping} showDays={false} />}
      <ProductTable products={products} showProfit={hasCost} showRequest={false} />
      <CostBreakdown
        hasProducts={products.length > 0}
        total={total}
        discounts={filedLines(toNum(inv.discountPct), nominalDiskon, inv.discountSteps)}
        subTotal={subTotal}
        dppNilaiLain={dppNilaiLain}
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
      <HistoryCard items={history} onDownloadProof={() => void handleProofDownload()} />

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
