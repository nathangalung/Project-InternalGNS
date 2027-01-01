import { Link } from "@tanstack/react-router"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import LoadError from "@/components/shared/LoadError"
import LoadingState from "@/components/shared/LoadingState"
import Modal from "@/components/shared/Modal"
import NavTrail from "@/components/shared/NavTrail"
import NotFoundState from "@/components/shared/NotFoundState"
import StateMessage from "@/components/shared/StateMessage"
import UnsavedDialog from "@/components/shared/UnsavedDialog"
import { useMe } from "@/features/auth/hooks"
import { clientCardFields, documentContact, pickedContact } from "@/features/clients/clientCard"
import { useClient, useClientContacts } from "@/features/clients/hooks"
import ProductAdd from "@/features/items/ProductAdd"
import type { ProductAddForm } from "@/features/items/ProductAdd/productAddForm"
import * as quotationsApi from "@/features/quotations/api"
import {
  useChangeQuotationClient,
  useEditLocks,
  useLiveChange,
  useQuotation,
  useQuotationLive,
  useUpdateQuotationContact,
} from "@/features/quotations/hooks"
import { useUnits } from "@/features/units/hooks"
import { resolveUnit } from "@/features/units/match"
import { useNavTrail } from "@/hooks/useNavTrail"
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard"
import { errorMessage, problemCode } from "@/lib/errors"
import { formatRupiah as formatRp, type StepValue } from "@/lib/format"
import { listCrumb, pageCrumb } from "@/lib/nav-trail"
import { canWriteCatalog, setsPrices } from "@/lib/rbac"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import type { QuotationDetail } from "@/types/api"
import { toItemInput } from "./adapters"
import ClientChangeModal from "./ClientChangeModal"
import DiscountModal from "./DiscountModal"
import { HEADER_PART, headerInput, linePart, lockOwners, saveDraft } from "./draftEdit"
import Step1Client, { type Client } from "./Step1Client"
import Step2Product from "./Step2Product"
import Step3Shipping from "./Step3Shipping"
import Step4Summary from "./Step4Summary"
import { isEditable, quotationStatusLabel } from "./status"
import { useQuotationWizard } from "./useQuotationWizard"
import WizardSteps from "./WizardSteps"
import { type ProductItem, seedFromDetail, WIZARD_STEPS as steps, upsertProduct } from "./wizard"
import { wizardClasses } from "./wizard-styles"

type QuotationEditProps = {
  quotationId: string
  // Step to open first
  startStep?: number
  // Line to open first
  startLine?: number
}

// Who else holds the header
const headerNotice =
  "rounded-lg border border-warning/40 bg-warning/6 px-4 py-3 text-sm text-accent-800"

// A renewal was refused
const LOST_HEADER =
  "Klien, pengiriman, syarat dan diskon sempat dibuka pengguna lain saat halaman ini tidak aktif. Isian yang belum Anda ubah mengikuti data terbaru. Periksa lagi sebelum menyimpan."
const LOST_LINE =
  "Produk ini sempat dibuka pengguna lain saat halaman ini tidak aktif, jadi perubahan di sini tidak dapat disimpan. Tutup lalu buka lagi untuk melihat isi terbaru."
const RELOAD_FAILED = "Gagal memuat data terbaru quotation ini. Coba lagi."

// Live multi-user edit of a draft.
export default function QuotationEdit({ quotationId, startStep, startLine }: QuotationEditProps) {
  const { data: unitsData } = useUnits()
  // Non-pricing roles see no harga jual.
  const pricing = setsPrices(useMe().data?.role)
  const {
    step,
    setStep,
    isNextDisabled,
    selectedClient,
    setSelectedClient,
    selectedContactId,
    setSelectedContactId,
    showProductAdd,
    setShowProductAdd,
    setProductAddOpen,
    editingProduct,
    setEditingProduct,
    insertBefore,
    insertProduct,
    showDiscountModal,
    setShowDiscountModal,
    discountPct,
    setDiscountPct,
    discountSteps,
    setDiscountSteps,
    ppnEnabled,
    setPpnEnabled,
    shippingPpn,
    setShippingPpn,
    products,
    prodPageSize,
    setProdPageSize,
    prodPage,
    setProdPage,
    shippingAddress,
    setShippingAddress,
    shippingTime,
    setShippingTime,
    shippingCost,
    setShippingCost,
    paymentTerms,
    setPaymentTerms,
    validityDays,
    setValidityDays,
    clientRefNo,
    setClientRefNo,
    gates: { isAddressValid, isShippingTimeFilled, areTermsFilled },
    summary,
    unitByText,
    fixLines,
    unsentLines,
    seed,
    syncFromServer,
    setProducts,
  } = useQuotationWizard(unitsData, pricing)

  const numericQuotationId = Number(quotationId)
  const hasNumericQuotationId = Number.isInteger(numericQuotationId) && numericQuotationId > 0
  const qid = hasNumericQuotationId ? numericQuotationId : undefined
  const { data: detail, isPending: isDetailPending, refetch } = useQuotation(qid)
  const quotationNo = detail?.quotationNo
  // Fallback without a trail.
  const trailFallback = useMemo(
    () => [
      listCrumb("/quotations"),
      pageCrumb(`/quotations/${quotationId}`, `Quotation ${quotationNo ?? quotationId}`),
    ],
    [quotationId, quotationNo],
  )
  const nav = useNavTrail(trailFallback)
  const updateContactMutation = useUpdateQuotationContact()
  const live = useLiveChange(qid)
  // Line waiting for delete confirmation
  const [pendingDelete, setPendingDelete] = useState<number | null>(null)
  // A lapsed claim reloads.
  const locks = useEditLocks(qid, async (part, err) => {
    const reload = refetch()
    if (problemCode(err) !== "edit_locked") return
    if (part !== HEADER_PART) toast.error(LOST_LINE)
    else toast.error((await reload).isSuccess ? LOST_HEADER : RELOAD_FAILED)
  })
  const { data: me } = useMe()
  const editable = detail ? isEditable(detail.status) : false
  useQuotationLive(editable ? qid : undefined, detail?.locks, me?.id)
  const owners = useMemo(() => lockOwners(detail?.locks ?? [], me?.id), [detail?.locks, me?.id])
  // Editable once read after claiming.
  const [headerRead, setHeaderRead] = useState(false)
  const headerClaimed = locks.holds(HEADER_PART)
  if (headerRead && !headerClaimed) setHeaderRead(false)
  const holdsHeader = headerClaimed && headerRead
  // Contacts of the quotation's own client.
  const { data: contacts = [] } = useClientContacts(detail?.companyClientId)
  const { data: clientRow } = useClient(detail?.companyClientId)

  // Ganti Klien saves at once.
  const lockedClient: Client | undefined = useMemo(() => {
    if (!detail) return undefined
    const contactId = selectedContactId ?? detail.contactId
    // Stored contact reads server channels.
    const stored = contactId === detail.contactId
    const clientCard = clientCardFields(
      { contactName: stored ? detail.contactName : undefined },
      clientRow,
      stored ? documentContact(detail) : pickedContact(contacts, contactId),
    )
    return {
      id: String(detail.companyClientId),
      name: detail.companyClientName,
      contactName: clientCard.contactName ?? "",
      country: clientRow?.countryCode ?? "",
      phone: clientCard.phone,
      email: clientCard.email,
      tkuId: clientCard.tkuId,
      npwp: clientCard.npwp,
      address: clientCard.address,
    }
  }, [detail, clientRow, contacts, selectedContactId])
  const clientOptions = lockedClient ? [lockedClient] : []
  const currentClient = lockedClient?.id === selectedClient ? lockedClient : undefined

  const unitNameById = useMemo(() => {
    const m = new Map<number, string>()
    for (const u of unitsData ?? []) m.set(u.id, u.code)
    return m
  }, [unitsData])

  const toSeed = useCallback(
    (d: QuotationDetail) => seedFromDetail(d, unitNameById),
    [unitNameById],
  )

  // Seed once, then follow the server.
  const hydrated = useRef(false)
  const [seeded, setSeeded] = useState(false)
  useEffect(() => {
    if (!detail || !unitsData) return
    if (!hydrated.current) {
      hydrated.current = true
      seed(toSeed(detail))
      setSeeded(true)
      return
    }
    syncFromServer(toSeed(detail))
  }, [detail, unitsData, seed, syncFromServer, toSeed])

  const { acquire, release } = locks

  // Fresh header under its claim.
  const claimHeader = useCallback(
    async (quiet = false): Promise<QuotationDetail | null> => {
      if (!(await acquire(HEADER_PART, { quiet }))) return null
      const fresh = await refetch()
      if (!fresh.isSuccess) {
        void release(HEADER_PART)
        toast.error(RELOAD_FAILED)
        return null
      }
      syncFromServer(toSeed(fresh.data))
      setHeaderRead(true)
      return fresh.data
    },
    [acquire, release, refetch, syncFromServer, toSeed],
  )

  // Quietly, retried when their hold ends.
  const onHeaderStep = step >= 3
  const [headerFailed, setHeaderFailed] = useState(false)
  // Keeps Simpan from reclaiming the header.
  const leaving = useRef(false)
  useEffect(() => {
    if (!editable || !onHeaderStep || holdsHeader || owners.header || leaving.current) return
    void claimHeader(true).then((d) => setHeaderFailed(!d))
  }, [editable, onHeaderStep, holdsHeader, owners.header, claimHeader])

  const headerFields = {
    discountPct,
    discountSteps,
    ppnEnabled,
    shippingPpn,
    shippingAddress,
    shippingTime,
    shippingCost,
    paymentTerms,
    validityDays,
    clientRefNo,
  }

  // Header input not saved yet
  const headerTyped =
    detail !== undefined &&
    seeded &&
    JSON.stringify(headerInput(detail, headerFields)) !==
      JSON.stringify(headerInput(detail, toSeed(detail)))
  const contactPicked =
    detail !== undefined && seeded && selectedContactId !== (detail.contactId || undefined)
  const { blocker, release: allowLeave } = useUnsavedGuard(
    headerTyped || contactPicked || showProductAdd,
  )

  const {
    totalCost: summaryTotalCost,
    total: summaryTotal,
    discounts,
    productGross,
    subTotal: summarySubTotal,
    dpp: summaryDpp,
    ppn: summaryPpn,
    grandTotal: summaryGrandTotal,
    profit: summaryProfit,
  } = summary

  // Back along the trail when possible.
  function goToDetail() {
    nav.leaveTo(trailFallback[1])
  }

  // False once refused, the hook toasts.
  function change(run: () => Promise<unknown>): Promise<boolean> {
    return live.mutateAsync(run).then(
      () => true,
      () => false,
    )
  }

  function lineInput(p: ProductItem) {
    return toItemInput(p, resolveUnit(unitByText, p.unit)?.id ?? 0, pricing)
  }

  // Claim first, then read fresh.
  async function readLine(id: number): Promise<ProductItem | undefined> {
    const part = linePart(id)
    if (!(await acquire(part))) return undefined
    const fresh = await refetch()
    const line = fresh.data && toSeed(fresh.data).products.find((x) => x.id === id)
    if (fresh.isSuccess && line && !dialogOpen.current) return line
    void release(part)
    if (!fresh.isSuccess) toast.error(RELOAD_FAILED)
    else if (!line) toast.error("Produk ini sudah dihapus dari draf.")
    return undefined
  }

  // A single line opens at once.
  const opening = useRef(false)
  const dialogOpen = useRef(showProductAdd)
  dialogOpen.current = showProductAdd
  async function openLine(p: ProductItem) {
    if (opening.current) return
    opening.current = true
    const line = await readLine(p.id)
    opening.current = false
    if (!line) return
    setEditingProduct(line)
    setShowProductAdd(true)
  }

  // Open the requested line once.
  const started = useRef(false)
  useEffect(() => {
    if (started.current || !seeded) return
    started.current = true
    if (startLine === undefined && startStep === undefined) return
    setStep(startLine === undefined ? (startStep ?? 1) : 2)
    const line = products.find((p) => p.id === startLine)
    if (line) void openLine(line)
  })

  async function saveLine(data: ProductAddForm): Promise<boolean> {
    if (qid === undefined) return false
    const editing = editingProduct
    const [line] = upsertProduct(editing ? [editing] : [], editing, data)
    if (!editing) {
      // A line deleted meanwhile, it goes last.
      const before = products.some((p) => p.id === insertBefore) ? insertBefore : undefined
      return change(() => quotationsApi.addLines(qid, [lineInput(line)], before))
    }
    const saved = await change(() => quotationsApi.updateLine(qid, editing.id, lineInput(line)))
    // The server drops the hidden price.
    if (saved && !pricing && line.itemId !== editing.itemId) {
      toast.info("Produk diganti, jadi harga jualnya perlu diisi lagi oleh Kepala Operasional.")
    }
    return saved
  }

  // Closing frees the line.
  function setLineOpen(open: boolean) {
    if (!open && editingProduct) void release(linePart(editingProduct.id))
    setProductAddOpen(open)
  }

  // Claimed so no saved contact is overwritten.
  async function pickContact(id: number | undefined) {
    if (id === selectedContactId) return
    if (!holdsHeader && !(await claimHeader())) return
    setSelectedContactId(id)
  }

  // Ganti Klien claims the header itself.
  const [changingClient, setChangingClient] = useState(false)
  const clientClaim = useRef(false)
  const changeClient = useChangeQuotationClient()

  async function openClientChange() {
    if (!holdsHeader) {
      if (!(await acquire(HEADER_PART))) return
      clientClaim.current = true
    }
    setChangingClient(true)
  }

  function closeClientChange() {
    setChangingClient(false)
    if (!clientClaim.current) return
    clientClaim.current = false
    void release(HEADER_PART)
  }

  async function saveClient(clientId: number, contactId: number | undefined) {
    if (qid === undefined) return null
    try {
      await changeClient.mutateAsync({ id: qid, input: { clientId, contactId } })
    } catch (err) {
      return errorMessage(err, "Gagal mengganti klien quotation.")
    }
    toast.success("Klien quotation diganti.")
    closeClientChange()
    return null
  }

  // Discount from product step claims header.
  const discountClaim = useRef(false)

  async function openDiscount() {
    if (!holdsHeader) {
      if (!(await claimHeader())) return
      discountClaim.current = true
    }
    setShowDiscountModal(true)
  }

  function closeDiscount(open: boolean) {
    setShowDiscountModal(open)
    if (open || !discountClaim.current) return
    discountClaim.current = false
    void release(HEADER_PART)
  }

  function saveDiscount(val: number, steps: StepValue[] | null) {
    const own = discountClaim.current
    discountClaim.current = false
    setShowDiscountModal(false)
    if (!detail || qid === undefined) return
    setDiscountPct(val)
    setDiscountSteps(steps)
    const input = headerInput(detail, {
      ...headerFields,
      discountPct: val,
      discountSteps: steps,
    })
    void change(() => quotationsApi.updateHeader(qid, input)).then((saved) => {
      if (!saved) {
        setDiscountPct(discountPct)
        setDiscountSteps(discountSteps)
      }
      if (own) void release(HEADER_PART)
    })
  }

  // PPN switch saves the header at once.
  async function savePpn(on: boolean) {
    if (!detail || qid === undefined) return
    const own = !holdsHeader
    const base = own ? await claimHeader() : detail
    if (!base) return
    const fields = own ? toSeed(base) : headerFields
    setPpnEnabled(on)
    const input = headerInput(base, { ...fields, ppnEnabled: on })
    void change(() => quotationsApi.updateHeader(qid, input)).then((saved) => {
      if (!saved) setPpnEnabled(fields.ppnEnabled)
      if (own) void release(HEADER_PART)
    })
  }

  // Shown at once, put back if refused.
  function flipLine(p: ProductItem, next: Partial<ProductItem>, run: () => Promise<unknown>) {
    const prev = { noOffer: p.noOffer, checked: p.checked }
    const set = (v: Partial<ProductItem>) =>
      setProducts((ps) => ps.map((x) => (x.id === p.id ? { ...x, ...v } : x)))
    set(next)
    live.mutateAsync(run).catch(() => set(prev))
  }

  function toggleLine(id: number) {
    const p = products.find((x) => x.id === id)
    if (!p || qid === undefined) return
    flipLine(p, { noOffer: !p.noOffer }, () =>
      quotationsApi.setLineOffer(qid, id, Boolean(p.noOffer)),
    )
  }

  function checkLine(id: number) {
    const p = products.find((x) => x.id === id)
    if (!p || qid === undefined) return
    flipLine(p, { checked: p.checked === false }, () =>
      quotationsApi.setLineChecked(qid, id, p.checked === false),
    )
  }

  // A dialog, since confirm() blocks heartbeat.
  function deleteLine(id: number) {
    if (qid !== undefined) setPendingDelete(id)
  }

  function confirmDelete() {
    const id = pendingDelete
    setPendingDelete(null)
    if (qid === undefined || id === null) return
    void change(() => quotationsApi.deleteLine(qid, id))
  }

  function moveLine(id: number, position: number) {
    if (qid !== undefined) void change(() => quotationsApi.moveLine(qid, id, position))
  }

  function importLines(lines: ProductItem[]) {
    if (qid === undefined || lines.length === 0) return
    void change(() => quotationsApi.addLines(qid, lines.map(lineInput)))
  }

  // Header needs address and both terms.
  const headerReady = isAddressValid && areTermsFilled
  const saving = live.isPending || updateContactMutation.isPending

  async function handleSave() {
    if (!detail || qid === undefined) return
    // Typed before losing the claim.
    if (headerTyped && !holdsHeader) {
      if (await claimHeader()) toast.error(LOST_HEADER)
      return
    }
    const input = headerInput(detail, headerFields)
    const saved = await saveDraft({
      holdsHeader,
      contactId: selectedContactId !== detail.contactId ? selectedContactId : undefined,
      acquireHeader: () => acquire(HEADER_PART),
      releaseHeader: () => release(HEADER_PART),
      saveHeader: () => live.mutateAsync(() => quotationsApi.updateHeader(qid, input)),
      saveContact: (contactId) => updateContactMutation.mutateAsync({ id: qid, contactId }),
    })
    if (!saved) return
    leaving.current = true
    allowLeave()
    // Frees it sooner than leaving would.
    void release(HEADER_PART)
    goToDetail()
  }

  if (!hasNumericQuotationId || (!detail && !isDetailPending)) {
    return (
      <NotFoundState
        title="Quotation Tidak Ditemukan"
        backTo={{ to: "/quotations", label: "Kembali ke Daftar Quotation" }}
      />
    )
  }
  if (!detail) return <LoadingState label="Memuat quotation..." />
  if (!editable) {
    return (
      <StateMessage
        title="Quotation Tidak Dapat Diubah"
        action={
          <Link
            to="/quotations/$id"
            params={{ id: quotationId }}
            className={`${ui.btnPrimary} no-underline`}
          >
            Kembali ke Detail Quotation
          </Link>
        }
      >
        Hanya quotation berstatus Draf yang dapat diubah. Status saat ini{" "}
        {quotationStatusLabel(detail.status)}.
        {detail.canRevise && " Gunakan Buat Revisi di halaman detail untuk membuat draf baru."}
      </StateMessage>
    )
  }

  return (
    <>
      <div className={ui.pageContent}>
        {/* Header & Stepper */}
        <div className={wizardClasses.headerSection}>
          <div className={wizardClasses.headerLeft}>
            <NavTrail current={`Ubah Quotation ${detail.quotationNo}`} fallback={trailFallback} />
            <h1 className={ui.detailTitle}>
              Ubah Quotation <span className="inline-block">{detail.quotationNo}</span>
            </h1>
          </div>

          <div className={wizardClasses.headerActions}>
            {step > 1 && (
              <button
                type="button"
                className={`${ui.btnOutline} sm:min-w-[120px]`}
                onClick={() => setStep(step - 1)}
              >
                <svg
                  aria-hidden="true"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M19 12H5M12 5l-7 7 7 7" />
                </svg>{" "}
                Kembali
              </button>
            )}
            {step < steps.length && (
              <button
                type="button"
                className={`${ui.btnPrimary} sm:min-w-[120px]`}
                onClick={() => setStep(step + 1)}
                disabled={isNextDisabled}
              >
                Lanjut{" "}
                <svg
                  aria-hidden="true"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="-scale-x-100"
                >
                  <path d="M19 12H5M12 5l-7 7 7 7" />
                </svg>
              </button>
            )}
            {step === steps.length && (
              <button
                type="button"
                className={`${ui.btnPrimary} min-w-[148px]`}
                disabled={(holdsHeader && !headerReady) || saving}
                onClick={() => void handleSave()}
              >
                {saving ? "Menyimpan..." : "Simpan"}
              </button>
            )}
          </div>
        </div>

        <WizardSteps steps={steps} current={step} />

        {/* Render Step Components */}
        {(onHeaderStep || step === 1) && owners.header && (
          <div role="status" className={headerNotice}>
            Klien, narahubung, pengiriman, syarat pembayaran, masa berlaku dan diskon sedang diubah
            oleh {owners.header}. Bagian ini dapat diubah lagi setelah selesai.
          </div>
        )}
        {onHeaderStep && headerFailed && !holdsHeader && !owners.header && (
          <LoadError
            message="Bagian ini belum dapat diubah karena data terbaru gagal dimuat."
            onRetry={() => void claimHeader().then((d) => setHeaderFailed(!d))}
          />
        )}
        {step === 1 && (
          <Step1Client
            search=""
            setSearch={() => undefined}
            filteredClients={clientOptions}
            selectedClient={selectedClient}
            setSelectedClient={setSelectedClient}
            setShowClientAdd={() => undefined}
            contacts={contacts}
            selectedContactId={selectedContactId}
            setSelectedContactId={(id) => void pickContact(id)}
            lockClient
            onChangeClient={owners.header ? undefined : () => void openClientChange()}
            contactReadOnly={Boolean(owners.header)}
          />
        )}
        {step === 2 && (
          <Step2Product
            pricing={pricing}
            products={products}
            unitByText={unitByText}
            clientId={detail?.companyClientId}
            deleteProduct={deleteLine}
            toggleNoOffer={toggleLine}
            toggleChecked={checkLine}
            insertProduct={insertProduct}
            moveProduct={moveLine}
            editProduct={(p) => void openLine(p)}
            lockedBy={owners.lines}
            setEditingProduct={setEditingProduct}
            setShowProductAdd={setShowProductAdd}
            prodPageSize={prodPageSize}
            setProdPageSize={setProdPageSize}
            prodPage={prodPage}
            setProdPage={setProdPage}
            setShowDiscountModal={(show) => (show ? void openDiscount() : closeDiscount(false))}
            discountPct={discountPct}
            discountSteps={discountSteps}
            formatRp={formatRp}
            summaryTotalCost={summaryTotalCost}
            summaryTotal={summaryTotal}
            discounts={discounts}
            summaryProfit={summaryProfit}
            summarySubTotal={summarySubTotal}
            summaryDpp={summaryDpp}
            summaryPpn={summaryPpn}
            summaryGrandTotal={summaryGrandTotal}
            withPPN={ppnEnabled}
            shippingPpn={shippingPpn}
            shippingCost={shippingCost}
            setWithPPN={pricing ? (on) => void savePpn(on) : undefined}
            onImportProducts={importLines}
            quotationId={numericQuotationId}
          />
        )}
        {step === 3 && (
          <Step3Shipping
            pricing={pricing}
            shippingAddress={shippingAddress}
            setShippingAddress={setShippingAddress}
            shippingTime={shippingTime}
            setShippingTime={setShippingTime}
            shippingCost={shippingCost}
            setShippingCost={setShippingCost}
            isAddressValid={isAddressValid}
            isShippingTimeFilled={isShippingTimeFilled}
            withPPN={ppnEnabled}
            shippingPpn={shippingPpn}
            setShippingPpn={pricing ? setShippingPpn : undefined}
            readOnly={!holdsHeader}
          />
        )}
        {step === 4 && (
          <Step4Summary
            pricing={pricing}
            terms={{
              paymentTerms,
              setPaymentTerms,
              validityDays,
              setValidityDays,
              clientRefNo,
              setClientRefNo,
            }}
            currentClient={currentClient}
            shippingAddress={shippingAddress}
            shippingTime={shippingTime}
            shippingCost={shippingCost}
            products={products}
            summaryTotalCost={summaryTotalCost}
            summaryTotal={summaryTotal}
            discounts={discounts}
            summarySubTotal={summarySubTotal}
            summaryDpp={summaryDpp}
            summaryPpn={summaryPpn}
            withPPN={ppnEnabled}
            shippingPpn={shippingPpn}
            summaryProfit={summaryProfit}
            summaryGrandTotal={summaryGrandTotal}
            linesToFix={fixLines}
            linesToComplete={unsentLines}
            onGoToProducts={() => setStep(2)}
            readOnly={!holdsHeader}
          />
        )}
      </div>

      {/* Modals */}
      <DiscountModal
        open={showDiscountModal}
        onOpenChange={closeDiscount}
        initialDiscount={discountPct}
        initialSteps={discountSteps}
        productTotal={productGross}
        onSuccess={saveDiscount}
      />
      <ProductAdd
        key={editingProduct?.id}
        pricing={pricing}
        open={showProductAdd}
        initialLine={editingProduct}
        onOpenChange={setLineOpen}
        onSuccess={saveLine}
        clientId={detail?.companyClientId}
        allowIncomplete
        storeLinks={canWriteCatalog(me?.role)}
      />
      {changingClient && (
        <ClientChangeModal
          clientId={detail.companyClientId}
          contactId={detail.contactId}
          note="Pilih perusahaan lain, misalnya dari grup usaha yang sama, lalu narahubungnya. Produk, harga dan No. Referensi Klien tetap."
          onSave={saveClient}
          onClose={closeClientChange}
        />
      )}
      <UnsavedDialog blocker={blocker} />
      {pendingDelete !== null && (
        <Modal
          title="Hapus Produk Ini dari Quotation?"
          onClose={() => setPendingDelete(null)}
          className="max-w-[min(440px,92vw)]!"
          footer={
            <>
              <button
                type="button"
                className={ui.modalCancel}
                onClick={() => setPendingDelete(null)}
              >
                Batal
              </button>
              <button type="button" className={ui.modalSubmit} onClick={confirmDelete}>
                Hapus Produk
              </button>
            </>
          }
        >
          <p className="m-0 text-sm leading-6 text-dark-600">
            Produk ini langsung dihapus dari draf dan tidak dapat dikembalikan.
          </p>
        </Modal>
      )}
    </>
  )
}
