import { useNavigate } from "@tanstack/react-router"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import NavTrail from "@/components/shared/NavTrail"
import StateMessage from "@/components/shared/StateMessage"
import UnsavedDialog from "@/components/shared/UnsavedDialog"
import { useMe } from "@/features/auth/hooks"
import { documentContact } from "@/features/clients/clientCard"
import { fromClientRow } from "@/features/clients/helpers"
import { useClient } from "@/features/clients/hooks"
import ProductAdd from "@/features/items/ProductAdd"
import { usePoCoverage } from "@/features/purchases/hooks"
import DiscountModal from "@/features/quotations/DiscountModal"
import { fromApiSteps, toApiSteps } from "@/features/quotations/discount"
import Step2Product from "@/features/quotations/Step2Product"
import Step3Shipping from "@/features/quotations/Step3Shipping"
import Step4Summary, { type SummaryNotice } from "@/features/quotations/Step4Summary"
import { wizardGates, wizardSummary } from "@/features/quotations/wizard"
import { useUnits } from "@/features/units/hooks"
import { unitIndex } from "@/features/units/match"
import { useNavTrail, useTrailState } from "@/hooks/useNavTrail"
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard"
import { isVersionConflict } from "@/lib/errors"
import { formatRupiah as formatRp, type StepValue, toNum } from "@/lib/format"
import { listCrumb, pageCrumb } from "@/lib/nav-trail"
import { canWriteCatalog, seesCost, setsPrices } from "@/lib/rbac"
import { ui } from "@/lib/ui"
import type { PoUpdateItemsInput, PurchaseOrderItemRow, PurchaseOrderRow } from "@/types/api"
import {
  lineToInput,
  loadFailureMessage,
  type PoEditLine,
  poCrumbLabel,
  poLinesToEdit,
  poLinesToFix,
  poNeedsAddress,
  poPastGate,
  poSaveNotices,
  upsertPoLine,
} from "./adapters"
import { costNotices } from "./costNotices"
import { usePoItems, usePurchaseOrderByQuotation, useUpdatePoItems } from "./hooks"
import PoNumber from "./PoNumber"
import { isPoLockRefusal } from "./PurchaseOrderDetail/helpers"

type PurchaseOrderEditProps = {
  // Resolved from the route's quotation id
  po: PurchaseOrderRow
  // Step to open first
  startStep?: number
  // Line to open first
  startLine?: number
}

// No client step, client is fixed.
const steps = [
  { n: 1, label: "PRODUK" },
  { n: 2, label: "PENGIRIMAN" },
  { n: 3, label: "RINGKASAN" },
]

const arrowIcon = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M19 12H5M12 5l-7 7 7 7" />
  </svg>
)

export default function PurchaseOrderEdit({ po, startStep, startLine }: PurchaseOrderEditProps) {
  const poLabel = poCrumbLabel(po.poNumber, po.quotationNo)
  // No trail: the list, then this PO.
  const trailFallback = useMemo(
    () => [listCrumb("/purchase-orders"), pageCrumb(`/purchase-orders/${po.quotationId}`, poLabel)],
    [po.quotationId, poLabel],
  )
  const nav = useNavTrail(trailFallback)
  const navigate = useNavigate()
  const trailState = useTrailState()
  // No-harga-jual role edits purchase data only
  const role = useMe().data?.role
  const pricing = setsPrices(role)
  const [step, setStep] = useState(1)
  // Someone saved first, input stays
  const [conflict, setConflict] = useState(false)

  const { refetch: refetchPo } = usePurchaseOrderByQuotation(po.quotationId)
  const {
    refetch: refetchItems,
    isError: itemsError,
    isFetching: itemsFetching,
  } = usePoItems(po.id)
  const {
    data: unitsData,
    refetch: refetchUnits,
    isError: unitsError,
    isFetching: unitsFetching,
  } = useUnits()
  const { data: clientRow } = useClient(po.companyClientId)
  const updateMutation = useUpdatePoItems()
  // Costs the save must keep
  const { data: coverage } = usePoCoverage(seesCost(role) ? po.id : undefined)

  // The PO these lines belong to
  const [loaded, setLoaded] = useState<PurchaseOrderRow | null>(null)
  const hydrated = loaded !== null
  const [showProductAdd, setShowProductAdd] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [showDiscountModal, setShowDiscountModal] = useState(false)
  const [discountPct, setDiscountPct] = useState(0)
  // Stacked steps, else null
  const [discountSteps, setDiscountSteps] = useState<StepValue[] | null>(null)
  const [products, setProducts] = useState<PoEditLine[]>([])
  const [prodPageSize, setProdPageSize] = useState(5)
  const [prodPage, setProdPage] = useState(1)
  const [isRowDropdownOpen, setIsRowDropdownOpen] = useState(false)

  const [shippingAddress, setShippingAddress] = useState("")
  const [shippingTime, setShippingTime] = useState("")
  const [shippingCost, setShippingCost] = useState("")
  const [shippingPpn, setShippingPpn] = useState(true)
  const [ppnEnabled, setPpnEnabled] = useState(true)
  const [paymentTerms, setPaymentTerms] = useState("")
  const [clientRefNo, setClientRefNo] = useState("")
  // Form as loaded, to spot changes
  const [base, setBase] = useState<string | null>(null)

  const unitNameById = useMemo(() => {
    const m = new Map<number, string>()
    for (const u of unitsData ?? []) m.set(u.id, u.code)
    return m
  }, [unitsData])

  const unitByText = useMemo(() => unitIndex(unitsData), [unitsData])

  // Form state from stored PO.
  const hydrate = useCallback(
    (source: PurchaseOrderRow, items: PurchaseOrderItemRow[]) => {
      setProducts(
        poLinesToEdit(items, (id) => (id !== undefined ? (unitNameById.get(id) ?? "") : "")),
      )
      setDiscountPct(toNum(source.discountPct))
      setDiscountSteps(fromApiSteps(source.discountSteps))
      setShippingPpn(source.shippingPpn)
      setPpnEnabled(source.ppnEnabled)
      setPaymentTerms(source.paymentTerms ?? "")
      setClientRefNo(source.clientRefNo ?? "")
      const ship = items.find((it) => it.itemType === "shipping")
      setShippingAddress(ship?.shipDestination ?? "")
      setShippingTime(ship?.shippingDays ? String(ship.shippingDays) : "")
      setShippingCost(ship ? String(toNum(ship.sellingPrice)) : "")
      setBase(null)
      setConflict(false)
      setLoaded(source)
    },
    [unitNameById],
  )

  const typed = JSON.stringify([
    products,
    discountPct,
    discountSteps,
    shippingAddress,
    shippingTime,
    shippingCost,
    shippingPpn,
    ppnEnabled,
    paymentTerms,
    clientRefNo,
  ])
  if (hydrated && base === null) setBase(typed)
  const { blocker, release } = useUnsavedGuard(base !== null && base !== typed)

  // Open the requested line once
  const started = useRef(false)
  useEffect(() => {
    if (started.current || !hydrated) return
    started.current = true
    if (startLine === undefined && startStep === undefined) return
    setStep(startLine === undefined ? (startStep ?? 1) : 1)
    if (products.some((p) => p.id === startLine)) {
      setEditingId(startLine ?? null)
      setShowProductAdd(true)
    }
  })

  // Else a failed load leaves Lanjut disabled.
  const unitsFailed = unitsError && !unitsData
  const itemsFailed = itemsError
  const loadFailed = !hydrated && (unitsFailed || itemsFailed)

  // PO first: a save in between then conflicts.
  const load = useCallback(async () => {
    const fresh = await refetchPo()
    const items = await refetchItems()
    if (fresh.data && items.isSuccess) hydrate(fresh.data, items.data)
  }, [refetchPo, refetchItems, hydrate])

  function retryLoad() {
    if (unitsFailed) void refetchUnits()
    else void load()
  }

  // Never from cached lines.
  const hasUnits = unitsData !== undefined
  useEffect(() => {
    if (!hydrated && hasUnits) void load()
  }, [hydrated, hasUnits, load])

  // Typing an address keeps days and cost.
  function changeTime(v: string) {
    setShippingTime(v)
    if (v.trim() === "") setShippingCost("")
  }

  // Address optional until the PO gate.
  const addressRequired = poNeedsAddress(po.status, products)
  const { isAlamatOk, isWaktuFilled, hasContent } = wizardGates({
    shippingAddress,
    shippingTime,
    // A PO has no quotation terms.
    jatuhTempo: "",
    berlakuSampai: "",
    productCount: products.length,
    addressRequired,
  })

  // Why Simpan stays disabled
  const fixLines = poLinesToFix(products, unitByText, pricing, poPastGate(po.status))
  const saveNotices: SummaryNotice[] = poSaveNotices(po.status, products, shippingAddress, pricing)
    .map((n) => ({
      text: n.text,
      go: n.step === undefined ? undefined : () => setStep(n.step ?? 1),
      goLabel: n.step === 2 ? "Ke Langkah Pengiriman" : undefined,
    }))
    .concat(
      costNotices(products, coverage?.lines, unitByText).map((text) => ({
        text,
        // Lands on the cost section
        go: () =>
          void navigate({
            href: `${trailFallback[1].href}#pembelian-stok`,
            state: trailState,
          }),
        goLabel: "Ke Pembelian dan Stok",
      })),
    )
  const blocked =
    !hasContent ||
    !isAlamatOk ||
    products.length === 0 ||
    fixLines.length > 0 ||
    saveNotices.length > 0

  // The PO's own narahubung, never the client's.
  const poContact = documentContact(po)
  const currentClient = clientRow
    ? {
        ...fromClientRow(clientRow),
        narahubung: po.contactName ?? "",
        phone: poContact?.phone,
        email: poContact?.email,
      }
    : undefined
  const editingProduct = products.find((p) => p.id === editingId) ?? null

  // Preview only, server stores the totals.
  const {
    totalHargaBeli: summaryTotalHargaBeli,
    total: summaryTotal,
    discounts,
    productGross,
    subTotal: summarySubTotal,
    dpp: summaryDpp,
    ppn: summaryPpn,
    grandTotal: summaryGrandTotal,
    profit: summaryProfit,
  } = wizardSummary(products, discountPct, shippingCost, ppnEnabled, shippingPpn, discountSteps)

  async function handleSave() {
    // The summary names each reason
    if (blocked || !loaded) return
    const shipDays = Number(shippingTime)
    const input: PoUpdateItemsInput = {
      discountPct: String(discountPct),
      discountSteps: toApiSteps(discountSteps),
      // Server overwrites notes, so resend them.
      notes: loaded.notes,
      shippingAddress: shippingAddress.trim() || undefined,
      shippingDays: Number.isFinite(shipDays) && shipDays > 0 ? shipDays : undefined,
      shippingCost: shippingCost || undefined,
      shippingPpn: pricing ? shippingPpn : undefined,
      // Input roles keep the stored header.
      ppnEnabled: pricing ? ppnEnabled : undefined,
      paymentTerms: pricing ? paymentTerms : undefined,
      clientRefNo: pricing ? clientRefNo : undefined,
      items: products.map((p) => lineToInput(p, unitByText)),
    }
    try {
      await updateMutation.mutateAsync({ id: po.id, input, rowVersion: loaded.rowVersion })
      release()
      nav.leaveTo(trailFallback[1])
    } catch (err) {
      // Locked meanwhile: nothing left to edit.
      if (isPoLockRefusal(err)) {
        release()
        nav.leaveTo(trailFallback[1])
        return
      }
      // The user picks when to reload.
      if (isVersionConflict(err)) setConflict(true)
    }
  }

  return (
    <>
      <div className={ui.pageContent}>
        <div className="flex w-full items-center justify-between gap-4 max-sm:flex-col max-sm:items-stretch">
          <div className="flex min-w-0 flex-col gap-3">
            <NavTrail current={`Ubah ${poLabel}`} fallback={trailFallback} />
            <h1 className="text-2xl font-bold leading-8 tracking-tight text-dark-900 [overflow-wrap:anywhere]">
              Ubah Purchase Order <PoNumber value={po.poNumber} />
            </h1>
          </div>

          <div className="flex items-center gap-4 max-sm:*:flex-1">
            {step > 1 && (
              <button
                type="button"
                className={`${ui.btnOutline} w-[148px] max-sm:w-auto`}
                onClick={() => setStep(step - 1)}
              >
                {arrowIcon} Kembali
              </button>
            )}
            {step < steps.length && (
              <button
                type="button"
                className={`${ui.btnPrimary} w-[148px] max-sm:w-auto`}
                onClick={() => setStep(step + 1)}
                disabled={!hydrated}
              >
                Lanjut <span className="inline-flex -scale-x-100">{arrowIcon}</span>
              </button>
            )}
            {step === steps.length && (
              <button
                type="button"
                className={`${ui.btnPrimary} w-[148px] max-sm:w-auto`}
                disabled={!hydrated || blocked || updateMutation.isPending}
                onClick={() => void handleSave()}
              >
                {updateMutation.isPending ? "Menyimpan..." : "Simpan"}
              </button>
            )}
          </div>
        </div>

        {conflict && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-[#FEF3C7] p-4 text-sm text-[#92400E]"
          >
            <p className="m-0 min-w-0 flex-1 basis-60">
              PO ini sudah diubah pengguna lain, jadi perubahan di halaman ini belum tersimpan.
              Catat dulu yang perlu, lalu muat versi terbarunya. Isian di halaman ini akan diganti.
            </p>
            <button
              type="button"
              className={ui.btnOutline}
              disabled={itemsFetching}
              onClick={() => void load().then(() => setStep(1))}
            >
              {itemsFetching ? "Memuat..." : "Muat Versi Terbaru"}
            </button>
          </div>
        )}

        {loadFailed ? (
          <StateMessage
            title="Halaman Ubah PO Belum Dapat Dibuka"
            action={
              <button
                type="button"
                className={ui.btnPrimary}
                disabled={unitsFetching || itemsFetching}
                onClick={retryLoad}
              >
                {unitsFetching || itemsFetching ? "Memuat..." : "Coba Lagi"}
              </button>
            }
          >
            <p className="m-0">{loadFailureMessage(unitsFailed, itemsFailed)}</p>
          </StateMessage>
        ) : (
          <>
            <ol className="m-0 flex w-full list-none items-start p-0">
              {steps.map((s, i) => {
                const isActive = i === step - 1
                return (
                  <li key={s.n} className="contents">
                    <div
                      className="flex flex-col items-center gap-2"
                      aria-current={isActive ? "step" : undefined}
                    >
                      <div
                        className={`flex h-10 w-[162px] items-center justify-center rounded-lg transition-all duration-300 ease-[ease] motion-reduce:transition-none max-sm:w-12 ${
                          isActive
                            ? "bg-primary-700 opacity-100 shadow-[0px_10px_15px_-3px_rgba(109,40,217,0.2),0px_4px_6px_-4px_rgba(109,40,217,0.2)]"
                            : "bg-dark-200 opacity-50"
                        }`}
                      >
                        <span
                          className={`text-sm font-bold ${isActive ? "text-white" : "text-dark-600"}`}
                        >
                          {s.n}
                        </span>
                      </div>
                      <span
                        className={`text-caption uppercase tracking-[1px] ${
                          isActive ? "font-bold text-primary-700" : "font-normal text-dark-600"
                        }`}
                      >
                        {s.label}
                      </span>
                    </div>
                    {i < steps.length - 1 && (
                      <div
                        aria-hidden="true"
                        className="mt-5 h-0.5 min-w-2 flex-1 bg-[rgba(203,213,225,0.3)]"
                      />
                    )}
                  </li>
                )
              })}
            </ol>

            {step === 1 && (
              <Step2Product
                pricing={pricing}
                fixedLines={!pricing}
                products={products}
                unitByText={unitByText}
                clientId={po.companyClientId}
                deleteProduct={(id) => setProducts((prev) => prev.filter((p) => p.id !== id))}
                setEditingProduct={(p) => setEditingId(p?.id ?? null)}
                setShowProductAdd={setShowProductAdd}
                prodPageSize={prodPageSize}
                setProdPageSize={setProdPageSize}
                prodPage={prodPage}
                setProdPage={setProdPage}
                isRowDropdownOpen={isRowDropdownOpen}
                setIsRowDropdownOpen={setIsRowDropdownOpen}
                setShowDiscountModal={setShowDiscountModal}
                discountPct={discountPct}
                discountSteps={discountSteps}
                formatRp={formatRp}
                summaryTotalHargaBeli={summaryTotalHargaBeli}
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
                setWithPPN={pricing ? setPpnEnabled : undefined}
                onImportProducts={(newProds) => setProducts((prev) => [...prev, ...newProds])}
                allowZeroQty
                autoCreate
              />
            )}
            {step === 2 && (
              <Step3Shipping
                pricing={pricing}
                readOnly={!pricing}
                shippingAddress={shippingAddress}
                setShippingAddress={setShippingAddress}
                shippingTime={shippingTime}
                setShippingTime={changeTime}
                shippingCost={shippingCost}
                setShippingCost={setShippingCost}
                isAlamatOk={isAlamatOk}
                addressRequired={addressRequired}
                isWaktuFilled={isWaktuFilled}
                formatRp={formatRp}
                withPPN={ppnEnabled}
                shippingPpn={shippingPpn}
                setShippingPpn={pricing ? setShippingPpn : undefined}
              />
            )}
            {step === 3 && (
              <Step4Summary
                pricing={pricing}
                poHeader={{ clientRefNo, setClientRefNo, paymentTerms, setPaymentTerms }}
                currentClient={currentClient}
                shippingAddress={shippingAddress}
                shippingTime={shippingTime}
                shippingCost={shippingCost}
                products={products}
                formatRp={formatRp}
                summaryTotalHargaBeli={summaryTotalHargaBeli}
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
                notices={saveNotices}
                noProductsText="Tambahkan minimal satu produk sebelum menyimpan PO."
                onGoToProducts={() => setStep(1)}
              />
            )}
          </>
        )}
      </div>

      <DiscountModal
        open={showDiscountModal}
        onOpenChange={setShowDiscountModal}
        initialDiscount={discountPct}
        initialSteps={discountSteps}
        productTotal={productGross}
        onSuccess={(val, steps) => {
          setDiscountPct(val)
          setDiscountSteps(steps)
          setShowDiscountModal(false)
        }}
      />
      <ProductAdd
        pricing={pricing}
        purchaseOnly={!pricing}
        open={showProductAdd}
        initialData={editingProduct}
        clientId={po.companyClientId}
        docKind="po"
        storeLinks={canWriteCatalog(role)}
        onOpenChange={(open) => {
          setShowProductAdd(open)
          if (!open) setEditingId(null)
        }}
        onSuccess={(data) => {
          setProducts((prev) => upsertPoLine(prev, editingProduct, data))
          setEditingId(null)
        }}
      />
      <UnsavedDialog blocker={blocker} />
    </>
  )
}
