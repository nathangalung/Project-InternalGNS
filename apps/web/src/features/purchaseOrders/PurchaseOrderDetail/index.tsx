import { useMemo, useRef, useState } from "react"
import FilePreviewModal from "@/components/shared/FilePreviewModal"
import HistoryTimeline from "@/components/shared/HistoryTimeline"
import Modal from "@/components/shared/Modal"
import { useMe } from "@/features/auth/hooks"
import StoreLinkModal from "@/features/items/StoreLinkModal"
import ClientChangeModal from "@/features/quotations/ClientChangeModal"
import ClientSummaryCard from "@/features/quotations/QuotationDetail/ClientSummaryCard"
import CostBreakdown from "@/features/quotations/QuotationDetail/CostBreakdown"
import ProductTable from "@/features/quotations/QuotationDetail/ProductTable"
import ShippingSummary from "@/features/quotations/QuotationDetail/ShippingSummary"
import type { ClientCard, ProductRow } from "@/features/quotations/types"
import { useNavTrail } from "@/hooks/useNavTrail"
import { downloadFile } from "@/lib/api-client"
import { previewKind } from "@/lib/file-preview"
import { formatDate, toNum } from "@/lib/format"
import { listCrumb } from "@/lib/nav-trail"
import {
  cancelsDelivered,
  canWriteCatalog,
  managesPOs,
  roleCanAccess,
  seesCost,
  seesPoFile,
} from "@/lib/rbac"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import type { PoCompletenessIssue, PoTransition, PurchaseOrderRow } from "@/types/api"
import { poHistoryEntry, poItemsToProducts, poItemsToShipping, poRowFromBackend } from "../adapters"
import * as poApi from "../api"
import {
  type PoDetails,
  useChangePoClient,
  useChangePoStatus,
  useDeliveryNoteDownload,
  usePoFileUrl,
  usePoHistory,
  usePoItems,
  usePoReadiness,
  usePoUpload,
  useRemovePoFile,
} from "../hooks"
import type { PoStatus } from "../types"
import UploadPoModal from "../UploadPoModal"
import CancelDeliveredModal from "./CancelDeliveredModal"
import CancelledCard from "./CancelledCard"
import CompletenessModal from "./CompletenessModal"
import CostSection from "./CostSection"
import DeliveryNoteModal from "./DeliveryNoteModal"
import { canDownloadDeliveryNote } from "./deliveryNote"
import FileCard from "./FileCard"
import Header from "./Header"
import ProfitCard from "./ProfitCard"
import { poBreakdown } from "./poBreakdown"
import { poClientEditable, poEditLockReason, uploadRules } from "./poEditRules"
import { completenessIssues, poErrorMessage } from "./poErrors"
import { deliveredEffect, nextGatedMove } from "./poStatus"
import ReasonModal from "./ReasonModal"
import StatusBar from "./StatusBar"

// Opened without a trail.
const fallback = [listCrumb("/purchase-orders")]

type PurchaseOrderDetailProps = {
  po: PurchaseOrderRow
  // PO client card with its narahubung
  clientCard?: ClientCard
  onEdit: () => void
}

export default function PurchaseOrderDetail({ po, clientCard, onEdit }: PurchaseOrderDetailProps) {
  const nav = useNavTrail(fallback)
  const { data: me } = useMe()
  const { data: poItems } = usePoItems(po.id)
  const { data: events, isLoading: historyLoading } = usePoHistory(po.id)
  const row = poRowFromBackend(po)
  const upload = usePoUpload(row)
  const changeStatus = useChangePoStatus()
  const removeFile = useRemovePoFile()

  // Pending choice, tied to its status
  const [choice, setChoice] = useState<{ from: PoStatus; t: PoTransition } | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const cancellable = po.status === "DELIVERED" && cancelsDelivered(me?.role)
  const [showUpload, setShowUpload] = useState(false)
  const [showReason, setShowReason] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  const fileUrl = usePoFileUrl(
    po.id,
    showPreview && previewKind(po.fileName) !== "none" ? (po.objectKey ?? undefined) : undefined,
  )
  const [showDnNotes, setShowDnNotes] = useState(false)
  // Line whose store link is being set
  const [linkRow, setLinkRow] = useState<ProductRow | null>(null)
  // Gate refusal and the stopped move
  const [gate, setGate] = useState<{ issues: PoCompletenessIssue[]; target: string } | null>(null)

  // A saved move drops a stale choice.
  const selected = choice?.from === po.status ? choice.t : null

  const products = useMemo(
    () => poItemsToProducts(poItems, toNum(po.discountPct), po.discountSteps !== undefined),
    [poItems, po.discountPct, po.discountSteps],
  )
  const shipping = useMemo(() => poItemsToShipping(poItems), [poItems])
  // Profit needs real cost data.
  const hasCost = useMemo(() => (poItems ?? []).some((it) => toNum(it.costPrice) > 0), [poItems])
  // Profit needs both price sides
  const sellingShown = po.poGrandTotal !== undefined
  const profitShown = hasCost && po.poTotalProfit !== undefined
  // Laba PO replaces the breakdown's.
  const showsProfit = po.status !== "CANCELLED" && roleCanAccess(me?.role, "profit-report")
  // Operational input edits purchase prices only
  const writes = managesPOs(me?.role)
  // What blocks the next move
  const next = writes ? nextGatedMove(po.status, po.allowedTransitions) : undefined
  const { data: readiness } = usePoReadiness(po.id, next !== undefined)
  const blockers = next ? (readiness?.issues ?? []) : []
  const editsLines = canWriteCatalog(me?.role)
  // Operational input never opens the PO file
  const seesFile = seesPoFile(me?.role)
  const history = useMemo(() => (events ?? []).map(poHistoryEntry), [events])

  const figures = poBreakdown(po)
  const totalShip = shipping.unitPrice
  const hasShipping = (poItems ?? []).some((it) => it.itemType === "shipping")
  const clientName = po.companyName
  // Heads move an open PO's client.
  const clientEditable = writes && poClientEditable(po)
  // Version the dialog opened with
  const [changingClient, setChangingClient] = useState<number | null>(null)
  const changeClient = useChangePoClient()

  async function saveClient(rowVersion: number, clientId: number, contactId: number | undefined) {
    try {
      await changeClient.mutateAsync({
        id: po.id,
        input: { clientId, contactId },
        rowVersion,
      })
    } catch (err) {
      return poErrorMessage(err, "Gagal mengganti klien PO.")
    }
    toast.success("Klien PO diganti.")
    setChangingClient(null)
    return null
  }

  // The gate's narahubung link.
  function changeContact() {
    setGate(null)
    setChangingClient(po.rowVersion)
  }
  const dnReady = canDownloadDeliveryNote(po)
  const downloadNote = useDeliveryNoteDownload()
  const editLockReason = poEditLockReason(po)
  const fileRemovable = po.status === "PENDING" || po.status === "UPLOADED"
  const hasFile = Boolean(po.objectKey && po.fileName)
  const rules = uploadRules(po.status, hasFile, upload.detailsLocked)

  // A double click moves once.
  const moving = useRef(false)

  async function applyStatus(t: PoTransition, note?: string) {
    if (moving.current) return
    moving.current = true
    try {
      await changeStatus.mutateAsync({ id: po.id, status: t.to, note })
      setShowReason(false)
      toast.success(`Status PO diubah menjadi ${t.label}.`)
      nav.back()
    } catch (err) {
      // Hook toasts all but the gate.
      const found = completenessIssues(err)
      if (found) {
        setShowReason(false)
        setGate({ issues: found, target: t.label })
      }
    } finally {
      moving.current = false
    }
  }

  function handleSave() {
    if (!selected) {
      nav.back()
      return
    }
    if (selected.requiresNote || selected.to === "DELIVERED") {
      setShowReason(true)
      return
    }
    void applyStatus(selected)
  }

  async function handleUploadSubmit(file: File | null, details: PoDetails) {
    const result = await upload.save(file, details)
    if (result.saved) setShowUpload(false)
    return result.errors
  }

  // The gate's PO number link.
  function enterPoNumber() {
    setGate(null)
    setShowUpload(true)
  }

  async function handleRemoveFile() {
    try {
      await removeFile.mutateAsync(po.id)
      setConfirmRemove(false)
    } catch {
      // Hook toasts the error.
    }
  }

  async function handleDownload() {
    if (!po.objectKey || !po.fileName) return
    try {
      const { downloadUrl } = await poApi.presignDownload(po.id)
      await downloadFile(downloadUrl, po.fileName)
    } catch {
      toast.error("Gagal mengunduh berkas PO.")
    }
  }

  // The first download issues the number.
  function downloadDeliveryNote() {
    return downloadNote(po)
  }

  async function handleDownloadDeliveryNote() {
    try {
      await downloadDeliveryNote()
    } catch {
      toast.error("Gagal mengunduh Surat Jalan.")
    }
  }

  // Heads add row notes first.
  function startDeliveryNote() {
    if (writes && poItems) setShowDnNotes(true)
    else void handleDownloadDeliveryNote()
  }

  return (
    <>
      <div className={ui.pageContent}>
        <Header
          poNumber={po.poNumber}
          quotationId={po.quotationId}
          quotationNo={po.quotationNo}
          poDate={formatDate(po.poDate)}
          deliveryNoteNumber={po.deliveryNoteNumber}
          legacyDnNo={po.legacyDnNo}
          invoiceNo={po.invoiceNo}
          onEdit={!editsLines || editLockReason ? undefined : onEdit}
          editLockReason={editsLines ? (editLockReason ?? undefined) : undefined}
          onDownloadDeliveryNote={dnReady ? startDeliveryNote : undefined}
          onDownloadLabels={() =>
            void poApi
              .downloadLabels(po.id, po.poNumber)
              .catch((err) => toast.error(poErrorMessage(err, "Gagal mengunduh label.")))
          }
        />
        <StatusBar
          status={po.status}
          selected={selected}
          transitions={po.allowedTransitions}
          saving={changeStatus.isPending}
          onSelect={(t) => setChoice(t ? { from: po.status, t } : null)}
          onSave={handleSave}
          onCancelDelivered={cancellable ? () => setCancelling(true) : undefined}
        />
        {po.cancelDocKey && <CancelledCard po={po} canDownload={seesFile} />}
        {next && blockers.length > 0 && (
          <div
            role="status"
            className="rounded-lg border border-warning/40 bg-warning/6 px-5 py-3.5 text-accent-800"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm font-medium">
                PO belum bisa diubah ke {next.label}. Lengkapi data berikut dulu.
              </span>
              <button
                type="button"
                className={ui.btnOutline}
                onClick={() => setGate({ issues: blockers, target: next.label })}
              >
                Lihat dan Lengkapi
              </button>
            </div>
            <ul className="m-0 mt-2 list-disc pl-5 text-sm">
              {blockers.slice(0, 5).map((issue) => (
                <li key={`${issue.kind}-${issue.id}`}>{issue.message}</li>
              ))}
              {blockers.length > 5 && <li>dan {blockers.length - 5} lainnya.</li>}
            </ul>
          </div>
        )}
        <FileCard
          fileName={po.fileName}
          uploadedAt={po.uploadedAt}
          fileLocked={rules.fileLocked}
          onUpload={writes && rules.editable ? () => setShowUpload(true) : undefined}
          onDownload={seesFile ? () => void handleDownload() : undefined}
          onPreview={
            seesFile && previewKind(po.fileName) !== "none" ? () => setShowPreview(true) : undefined
          }
          onRemove={writes && fileRemovable ? () => setConfirmRemove(true) : undefined}
        />
        <ClientSummaryCard
          clientName={clientName}
          clientId={po.companyClientId}
          clientCard={clientCard}
          paymentTerms={po.paymentTerms ?? null}
          onChangeClient={clientEditable ? () => setChangingClient(po.rowVersion) : undefined}
        />
        {hasShipping && (
          <ShippingSummary shipping={shipping} showPrice={sellingShown && totalShip > 0} />
        )}
        <ProductTable
          products={products}
          showProfit={profitShown}
          showPrices={sellingShown}
          showVendor
          onEditStoreLink={editsLines ? setLinkRow : undefined}
        />
        <div className="flex flex-col gap-5 empty:hidden xl:flex-row-reverse xl:items-start">
          {sellingShown && (
            <div className="w-full xl:max-w-md">
              <CostBreakdown
                hasProducts={products.length > 0}
                total={figures.total}
                discounts={figures.discounts}
                subTotal={figures.subTotal}
                otherTaxBase={figures.otherTaxBase}
                ppn12={figures.ppn12}
                withPPN={po.ppnEnabled}
                shippingPpn={po.shippingPpn}
                shipping={totalShip}
                totalProfit={figures.totalProfit}
                showProfit={profitShown && !showsProfit}
                grandTotal={figures.grandTotal}
              />
            </div>
          )}
          {showsProfit && (
            <div className="min-w-0 flex-1">
              <ProfitCard poId={po.id} />
            </div>
          )}
        </div>
        {seesCost(me?.role) && <CostSection poId={po.id} writes={editsLines} />}
        <HistoryTimeline
          title="Riwayat Status"
          entries={history}
          empty={historyLoading ? "Memuat riwayat..." : "Belum ada riwayat status."}
        />
      </div>

      {showUpload && (
        <UploadPoModal
          row={row}
          hasExistingFile={hasFile}
          submitting={upload.isPending}
          detailsLocked={upload.detailsLocked}
          checking={upload.checking}
          onClose={() => setShowUpload(false)}
          onSubmit={handleUploadSubmit}
        />
      )}

      {showPreview && po.objectKey && po.fileName && (
        <FilePreviewModal
          title="Pratinjau Berkas PO"
          fileName={po.fileName}
          address={fileUrl}
          onDownload={() => void handleDownload()}
          onClose={() => setShowPreview(false)}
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

      {showReason && selected && (
        <ReasonModal
          statusLabel={selected.label}
          effect={selected.requiresNote ? undefined : deliveredEffect(products, totalShip)}
          submitting={changeStatus.isPending}
          onClose={() => setShowReason(false)}
          onSubmit={(note) => void applyStatus(selected, note || undefined)}
        />
      )}

      {cancelling && cancellable && (
        <CancelDeliveredModal po={po} onClose={() => setCancelling(false)} />
      )}

      {confirmRemove && (
        <Modal
          title="Hapus Berkas PO?"
          onClose={() => setConfirmRemove(false)}
          footer={
            <>
              <button
                type="button"
                className={ui.modalCancel}
                onClick={() => setConfirmRemove(false)}
              >
                Batal
              </button>
              <button
                type="button"
                className={ui.modalSubmit}
                disabled={removeFile.isPending}
                onClick={() => void handleRemoveFile()}
              >
                {removeFile.isPending ? "Menghapus..." : "Hapus Berkas"}
              </button>
            </>
          }
        >
          <p className="m-0 pb-4 text-sm text-dark-600">
            Berkas {po.fileName} akan dilepas dari PO ini dan status kembali menjadi Pending.
          </p>
        </Modal>
      )}

      {showDnNotes && poItems && (
        <DeliveryNoteModal
          poId={po.id}
          rowVersion={po.rowVersion}
          items={poItems}
          onDownload={downloadDeliveryNote}
          onClose={() => setShowDnNotes(false)}
        />
      )}

      {gate && (
        <CompletenessModal
          issues={gate.issues}
          target={gate.target}
          quotationId={po.quotationId}
          onClose={() => setGate(null)}
          onEnterPoNumber={writes && rules.editable ? enterPoNumber : undefined}
          onChangeContact={clientEditable ? changeContact : undefined}
        />
      )}

      {changingClient !== null && (
        <ClientChangeModal
          clientId={po.companyClientId}
          contactId={po.contactId}
          allowSame
          note="Pilih perusahaan lain, misalnya dari grup usaha yang sama, atau narahubung lain. Quotation tetap atas nama klien semula, dan invoice berikutnya ditagihkan ke klien yang dipilih."
          onSave={(clientId, contactId) => saveClient(changingClient, clientId, contactId)}
          onClose={() => setChangingClient(null)}
        />
      )}
    </>
  )
}
