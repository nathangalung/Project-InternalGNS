import { useEffect, useId, useMemo, useRef, useState } from "react"
import Modal from "@/components/shared/Modal"
import { optionalCls } from "@/features/clients/ClientAdd/clientAddForm"
import * as itemsApi from "@/features/items/api"
import {
  useActiveVendorOptions,
  useItemPriceHistory,
  useItemSearch,
  useItems,
  useItemVendors,
  useLineRecommendation,
} from "@/features/items/hooks"
import { COST_REQUIRED_ERROR, costMissing } from "@/features/items/itemKinds"
import { findVendorByName } from "@/features/items/vendorLink"
import { useUnits } from "@/features/units/hooks"
import { unitChoices } from "@/features/units/match"
import * as vendorsApi from "@/features/vendors/api"
import { useCreateVendor } from "@/features/vendors/hooks"
import { useDebouncedValue } from "@/hooks/useDebouncedValue"
import { errorMessage } from "@/lib/errors"
import { formatPercent, toNum } from "@/lib/format"
import { impaCodeError, normalizeImpa } from "@/lib/impa"
import { lookupFailure } from "@/lib/lookup"
import { moneyFromStored } from "@/lib/money-input"
import { INLINE_LOOKUP } from "@/lib/query-client"
import { keepLines, singleLine } from "@/lib/single-line"
import { productUrlError } from "@/lib/store-link"
import { ui } from "@/lib/ui"
import ProductCreateModal from "../ProductCreateModal"
import {
  type AutofillBase,
  applyUntouched,
  costWarning,
  linkedVendorOption,
  mergeVendorOptions,
  offerHint,
  recommendationFields,
  stockText,
  storedCosts,
  withSavedVendors,
} from "./autofill"
import { copyNote, copyRow, matchedCatalog } from "./copyOffer"
import IdentityCard from "./IdentityCard"
import PriceConfirmModal from "./PriceConfirmModal"
import {
  type CatalogItem,
  type DropdownKey,
  EMPTY_VENDOR_FORM,
  INITIAL_FORM,
  type NewVendorForm,
  type PriceHistoryOption,
  type ProductAddForm,
  type ProductAddInitialLine,
  type VendorOption,
} from "./productAddForm"
import VendorAddModal from "./VendorAddModal"
import VendorPriceCard from "./VendorPriceCard"

type ProductAddProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  // False keeps the dialog and its input
  onSuccess?: (data: ProductAddForm & { profit: number }) => undefined | Promise<boolean>
  initialLine?: ProductAddInitialLine | null
  // Client whose history picks the defaults
  clientId?: number
  // A quotation draft may stay unpriced
  allowIncomplete?: boolean
  // Document the line belongs to
  docKind?: "quotation" | "po"
  // False hides harga jual and history
  pricing?: boolean
  // Only harga beli and vendor change
  purchaseOnly?: boolean
  // Catalog writers may set the store link
  storeLinks?: boolean
}

const DIALOG_TITLE = {
  quotation: { add: "Tambah Produk ke Quotation", edit: "Ubah Produk Quotation" },
  po: { add: "Tambah Produk ke PO", edit: "Ubah Produk PO" },
}

// Renders only while open, fresh each time.
export default function ProductAdd({ open, ...props }: ProductAddProps) {
  if (!open) return null
  return <ProductAddDialog {...props} />
}

type NewProductSeed = { name: string; impaCode: string }

// Rp0 means never priced.
function knownPrice(price: number | null | undefined): number | null {
  return price !== undefined && price !== null && price > 0 ? price : null
}

// Form from the saved line.
function formFrom(initialLine: ProductAddInitialLine): ProductAddForm {
  return {
    requestedImpa: initialLine.requestedImpa ?? initialLine.impaCode ?? "",
    // An input drops line breaks.
    requestedName: singleLine(initialLine.requestedName ?? initialLine.name ?? ""),
    impaCode: initialLine.impaCode,
    name: singleLine(initialLine.name),
    qty: String(initialLine.qty),
    unit: initialLine.unit,
    vendorName: initialLine.vendor,
    costPrice: moneyFromStored(initialLine.costPrice),
    sellingPrice: moneyFromStored(initialLine.sellingPrice),
    itemId: initialLine.itemId,
    requestedItemId: initialLine.requestedItemId,
    vendorProductId: initialLine.vendorProductId,
    vendorId: initialLine.vendorId,
    productUrl: initialLine.productUrl,
    internalNote: initialLine.internalNote,
  }
}

// Pickable before the vendor lists load.
function savedVendors(initialLine: ProductAddInitialLine | null | undefined): VendorOption[] {
  if (!initialLine?.vendor || initialLine.vendorId === undefined) return []
  return [
    {
      name: initialLine.vendor,
      price: initialLine.costPrice ?? 0,
      vendorId: initialLine.vendorId,
      vendorProductId: initialLine.vendorProductId,
    },
  ]
}

// The open dialog itself.
function ProductAddDialog({
  onOpenChange,
  onSuccess,
  initialLine,
  clientId,
  allowIncomplete = false,
  docKind = "quotation",
  pricing = true,
  purchaseOnly = false,
  storeLinks = false,
}: Omit<ProductAddProps, "open">) {
  const [form, setForm] = useState<ProductAddForm>(() =>
    initialLine ? formFrom(initialLine) : INITIAL_FORM,
  )
  const noteId = useId()
  const [openDropdown, setOpenDropdown] = useState<DropdownKey | null>(null)

  const [initialPrices, setInitialPrices] = useState<{
    cost: number | null
    selling: number | null
  }>(() => ({
    cost: knownPrice(initialLine?.costPrice),
    selling: knownPrice(initialLine?.sellingPrice),
  }))
  const [showConfirm, setShowConfirm] = useState(false)
  const [saving, setSaving] = useState(false)
  // Quote dates of emptied prices
  const [expired, setExpired] = useState<{ cost?: string; selling?: string }>({})

  const [pickedItemId, setPickedItemId] = useState<number | null>(initialLine?.itemId ?? null)
  // Item whose defaults are still to apply
  const [autofillFor, setAutofillFor] = useState<number | null>(null)
  // Vendor and prices at the pick
  const autofillBase = useRef<AutofillBase>({ vendorName: "", costPrice: "", sellingPrice: "" })
  const [addedVendors, setAddedVendors] = useState<VendorOption[]>(() => savedVendors(initialLine))
  // Create form and its start
  const [productNew, setProductNew] = useState<NewProductSeed | null>(null)
  // Request missing from catalog
  const [missing, setMissing] = useState<NewProductSeed | null>(null)
  const [showVendorNew, setShowVendorNew] = useState(false)
  const [newVendorForm, setNewVendorForm] = useState<NewVendorForm>(EMPTY_VENDOR_FORM)
  const [newVendorError, setNewVendorError] = useState<string | null>(null)
  const [newVendorSaving, setNewVendorSaving] = useState(false)
  // Salin ke Offer status and result
  const [copying, setCopying] = useState(false)
  const [copyMessage, setCopyMessage] = useState<{ text: string; ok: boolean } | null>(null)

  const { data: units } = useUnits()
  const unitOptions = useMemo(() => unitChoices(units, form.unit), [units, form.unit])

  // The box searches name or code.
  const productQueryRaw = form.name.trim()
  const productQueryDebounced = useDebouncedValue(productQueryRaw, 250)
  // Never offer a deactivated product.
  const productSearch = useItemSearch(
    productQueryDebounced,
    { limit: 10, isActive: true },
    INLINE_LOOKUP,
  )
  const itemsAllQuery = useItems({ limit: 50, isActive: true }, INLINE_LOOKUP)
  const searchResp = productSearch.data
  const itemsAll = itemsAllQuery.data
  const productCatalog: CatalogItem[] = useMemo(() => {
    if (productQueryDebounced.length > 0) {
      return (searchResp?.hits ?? []).map((h) => ({
        id: h.id,
        impaCode: h.impaCode ?? "",
        name: h.name,
        defaultUnitId: h.defaultUnitId,
        stock: stockText(h.stock),
      }))
    }
    return (itemsAll?.rows ?? []).map((r) => ({
      id: r.id,
      impaCode: r.impaCode ?? "",
      name: r.name,
      defaultUnitId: r.defaultUnitId,
    }))
  }, [productQueryDebounced, searchResp, itemsAll])

  const itemVendors = useItemVendors(pickedItemId ?? undefined)
  const unitId = units?.find((u) => u.code === form.unit)?.id
  // The product in this unit
  const hintRec = useLineRecommendation(form.itemId, clientId, unitId).data
  // Unchanged PO lines keep products.
  const stored = initialLine?.source
  const keepsItem = stored && form.itemId === stored.offeredItemId && unitId === stored.unitId
  const variantId = hintRec?.productUnitCode && !keepsItem ? hintRec.offerItemId : undefined
  const variantVendors = useItemVendors(variantId === pickedItemId ? undefined : variantId)
  const vendorRows = itemVendors.data
  // Every active vendor is searchable.
  const vendorQueryDebounced = useDebouncedValue(form.vendorName.trim(), 250)
  const vendorSearchQuery = useActiveVendorOptions(vendorQueryDebounced)
  const vendorSearch = vendorSearchQuery.data
  const vendorOptions: VendorOption[] = useMemo(() => {
    const remote = (variantVendors.data ?? []).map(linkedVendorOption)
    const known = new Set(remote.map((v) => v.vendorId))
    remote.push(...(vendorRows ?? []).filter((r) => !known.has(r.vendorId)).map(linkedVendorOption))
    const sameItem = pickedItemId === (initialLine?.itemId ?? null)
    return mergeVendorOptions(
      withSavedVendors(remote, addedVendors, sameItem),
      vendorSearch?.rows ?? [],
    )
  }, [vendorRows, variantVendors.data, addedVendors, vendorSearch, pickedItemId, initialLine])

  // Apply the recommendation once per pick.
  const recommendationQuery = useLineRecommendation(autofillFor ?? undefined, clientId)
  const recommendation = recommendationQuery.data
  const recommendationFresh = recommendationQuery.isSuccess && !recommendationQuery.isFetching
  // Offer stock and last purchase
  const hint =
    hintRec?.itemId === form.itemId
      ? offerHint(
          hintRec,
          form.vendorName === hintRec?.vendorName &&
            toNum(form.costPrice) === toNum(hintRec?.costPrice),
        )
      : ""
  const savedKind = form.itemId === initialLine?.itemId ? initialLine?.kind : undefined
  const kind = hintRec?.itemId === form.itemId ? hintRec?.kind : savedKind
  // An unknown kind waits for the server.
  const kindKnown = form.itemId === undefined || kind !== undefined
  const costRefused =
    kindKnown && form.costPrice.trim() !== "" && costMissing(toNum(form.costPrice), kind)
  const otherUnit = hintRec?.productUnitCode
  const oddCost = costWarning(
    toNum(form.costPrice),
    storedCosts(otherUnit ? variantVendors.data : vendorRows),
    form.unit,
    otherUnit ? { code: otherUnit, costs: storedCosts(vendorRows) } : undefined,
  )
  useEffect(() => {
    // Never fill a cached price.
    if (autofillFor === null || recommendation === undefined || !recommendationFresh) return
    if (recommendation && recommendation.itemId === autofillFor) {
      const fields = recommendationFields(recommendation)
      const { form: next, applied } = applyUntouched(form, autofillBase.current, fields)
      setForm(next)
      setInitialPrices((prev) => ({
        cost: applied.cost ? knownPrice(Number(next.costPrice)) : prev.cost,
        selling: applied.selling ? knownPrice(Number(next.sellingPrice)) : prev.selling,
      }))
      setExpired((prev) => ({
        cost: applied.cost ? recommendation.costExpiredOn : prev.cost,
        selling: applied.selling ? recommendation.sellingExpiredOn : prev.selling,
      }))
    }
    setAutofillFor(null)
  }, [autofillFor, recommendation, recommendationFresh, form])

  const priceHistory = useItemPriceHistory(pricing ? (pickedItemId ?? undefined) : undefined, 10)
  const priceHistoryRows = priceHistory.data
  const priceHistoryOptions: PriceHistoryOption[] = useMemo(
    () =>
      (priceHistoryRows ?? []).map((r) => ({
        label: `${r.quotationNo} - ${r.clientName}`,
        price: Number(r.sellingPrice) || 0,
      })),
    [priceHistoryRows],
  )

  const createVendor = useCreateVendor()

  const productOpen = openDropdown === "product"
  const vendorOpen = openDropdown === "vendor"

  const costValue = toNum(form.costPrice)
  const profit = toNum(form.sellingPrice) - costValue
  const profitPct = formatPercent(costValue > 0 ? (profit / costValue) * 100 : 0)

  const po = docKind === "po"
  const isRequestFilled = form.requestedName.trim().length > 0
  // A PO line is named by its offer.
  const isNamed = po ? form.name.trim().length > 0 : isRequestFilled
  const requestImpaError = impaCodeError(form.requestedImpa)
  const offerCodeError = po ? impaCodeError(form.impaCode) : null
  // Drafts open unit and qty on request.
  const isProductFilled = form.name.trim().length > 0 || (allowIncomplete && isRequestFilled)
  const isUnitFilled = isProductFilled && form.unit.trim().length > 0
  // Purchase-only edit never waits on product.
  const isQtyFilled = purchaseOnly || (isUnitFilled && form.qty.trim().length > 0)
  // A vendor links only a catalog offer.
  const hasOffer = purchaseOnly || form.itemId !== undefined
  const canPickVendor = isQtyFilled && hasOffer
  const exactVendor = vendorOptions.find((v) => v.name === form.vendorName)
  const isVendorFilled = canPickVendor && exactVendor !== undefined
  const isSellingPriceValid = !pricing || toNum(form.sellingPrice) > 0
  // Typed link, else the stored link.
  const linkUrl = form.productUrl ?? exactVendor?.storeUrl ?? ""
  const linkValid = !storeLinks || !exactVendor || productUrlError(linkUrl) === null
  // A typed vendor must be an option.
  const vendorTyped = form.vendorName.trim().length > 0
  const isLineIncomplete = !exactVendor || !isSellingPriceValid
  const canSubmit =
    requestImpaError === null &&
    offerCodeError === null &&
    linkValid &&
    !costRefused &&
    (allowIncomplete
      ? isNamed && isQtyFilled && (!vendorTyped || (exactVendor !== undefined && hasOffer))
      : isNamed && isVendorFilled && isSellingPriceValid)
  const pricesUnlocked = allowIncomplete ? isQtyFilled : isVendorFilled

  // Hand edits void running matches.
  const offerEdits = useRef(0)

  function handleChange(field: keyof ProductAddForm, value: string) {
    // Typed request drops the catalog pick.
    if (field === "requestedName" || field === "requestedImpa") {
      setForm((prev) => ({ ...prev, [field]: value, requestedItemId: undefined }))
      setCopyMessage(null)
      setMissing(null)
      return
    }
    // Typed offer drops the picked code.
    // A PO line keeps its own code.
    if (field === "name") {
      offerEdits.current += 1
      setForm((prev) => ({ ...prev, name: value, impaCode: po ? prev.impaCode : "" }))
      return
    }
    // A typed link belongs to its vendor.
    if (field === "vendorName") {
      setForm((prev) => ({ ...prev, vendorName: value, productUrl: undefined }))
      return
    }
    setForm((prev) => ({ ...prev, [field]: value }))
  }

  function closeIfMatch(key: DropdownKey) {
    setOpenDropdown((d) => (d === key ? null : d))
  }

  // The client's lines, unless edited.
  function requestedText() {
    return keepLines(form.requestedName, initialLine?.requestedName)
  }

  function handlePreSubmit() {
    if (!canSubmit || saving) return

    const currentCost = toNum(form.costPrice)
    const currentSelling = toNum(form.sellingPrice)

    const isCostChanged = initialPrices.cost !== null && currentCost !== initialPrices.cost
    const isSellingChanged =
      pricing && initialPrices.selling !== null && currentSelling !== initialPrices.selling

    if (isCostChanged || isSellingChanged) {
      setShowConfirm(true)
    } else {
      void executeSubmit()
    }
  }

  async function executeSubmit() {
    // Only a changed link is sent.
    const typed = form.productUrl?.trim()
    const productUrl =
      storeLinks && exactVendor && typed !== undefined && typed !== (exactVendor.storeUrl ?? "")
        ? typed
        : undefined
    const typedForm = { ...form, requestedName: requestedText(), kind }
    const data = exactVendor
      ? {
          ...typedForm,
          vendorId: exactVendor.vendorId,
          vendorProductId: exactVendor.vendorProductId,
          productUrl,
        }
      : {
          ...typedForm,
          vendorName: "",
          vendorId: undefined,
          vendorProductId: undefined,
          productUrl,
        }
    const saved = onSuccess?.({ ...data, profit })
    setShowConfirm(false)
    if (saved) {
      setSaving(true)
      const ok = await saved
      setSaving(false)
      if (!ok) return
    }
    onOpenChange(false)
  }

  // Closing unmounts, which resets everything.
  function handleCancel() {
    if (saving) return
    setShowConfirm(false)
    onOpenChange(false)
  }

  const productMatches = productCatalog.slice(0, 3)

  const vendorQuery = form.vendorName.trim().toLowerCase()
  const vendorMatches = vendorQuery
    ? vendorOptions.filter((v) => v.name.toLowerCase().includes(vendorQuery))
    : vendorOptions

  const currentCost = toNum(form.costPrice)
  const currentSelling = toNum(form.sellingPrice)
  const isCostChanged = initialPrices.cost !== null && currentCost !== initialPrices.cost
  const isSellingChanged =
    pricing && initialPrices.selling !== null && currentSelling !== initialPrices.selling

  // The list each dropdown shows.
  const productFailure = lookupFailure(
    productQueryDebounced.length > 0 ? productSearch : itemsAllQuery,
  )
  const vendorFailure = lookupFailure(itemVendors, vendorSearchQuery)
  const historyFailure = lookupFailure(priceHistory)
  const recommendationFailure = autofillFor === null ? null : lookupFailure(recommendationQuery)

  function pickVendor(v: VendorOption) {
    // Never the previous vendor price.
    const stale = v.expiredOn !== undefined
    setForm((prev) => ({
      ...prev,
      vendorName: v.name,
      costPrice: stale ? "" : v.price > 0 ? String(v.price) : prev.costPrice,
      vendorId: v.vendorId,
      vendorProductId: v.vendorProductId,
      productUrl: undefined,
    }))
    if (v.price > 0 || stale)
      setInitialPrices((prev) => ({ ...prev, cost: stale ? null : v.price }))
    setExpired((prev) => ({ ...prev, cost: v.expiredOn }))
    setOpenDropdown(null)
  }

  function pickHistoryPrice(price: number) {
    handleChange("sellingPrice", String(price))
    setInitialPrices((prev) => ({ ...prev, selling: price }))
    setOpenDropdown(null)
  }

  // Reuse an active same-name vendor.
  async function submitNewVendor() {
    const name = newVendorForm.name.trim()
    if (!name || newVendorSaving) return
    const price = toNum(newVendorForm.price)
    setNewVendorError(null)
    setNewVendorSaving(true)
    try {
      const existing = await vendorsApi.list({ q: name, isActive: true, limit: 20 })
      const vendor =
        findVendorByName(existing.rows, name) ??
        (await createVendor.mutateAsync({
          name,
          contactName: newVendorForm.contactName.trim() || undefined,
          phone: newVendorForm.phone.trim() || undefined,
          email: newVendorForm.email.trim() || undefined,
          storeUrl: newVendorForm.link.trim() || undefined,
        }))
      const newVendor: VendorOption = { name: vendor.name, price, vendorId: vendor.id }
      setAddedVendors((prev) =>
        prev.some((v) => v.vendorId === newVendor.vendorId) ? prev : [...prev, newVendor],
      )
      setForm((prev) => ({
        ...prev,
        vendorName: newVendor.name,
        costPrice: price > 0 ? String(price) : prev.costPrice,
        vendorId: newVendor.vendorId,
        vendorProductId: undefined,
        productUrl: undefined,
      }))
      if (price > 0) setInitialPrices((prev) => ({ ...prev, cost: price }))
      setShowVendorNew(false)
    } catch (err) {
      setNewVendorError(errorMessage(err, "Gagal menyimpan vendor."))
    } finally {
      setNewVendorSaving(false)
    }
  }

  // A pick fills offer code and name.
  function pickProduct(item: CatalogItem) {
    offerEdits.current += 1
    setMissing(null)
    setCopyMessage(null)
    setPickedItemId(item.id ?? null)
    setAutofillFor(item.id ?? null)
    // Pick clears the vendor, prices stay.
    autofillBase.current = {
      vendorName: "",
      costPrice: form.costPrice,
      sellingPrice: form.sellingPrice,
    }
    const unit =
      item.defaultUnitId && units ? units.find((u) => u.id === item.defaultUnitId) : undefined
    setForm((prev) => ({
      ...prev,
      itemId: item.id,
      impaCode: item.impaCode,
      name: item.name,
      vendorName: "",
      vendorId: undefined,
      vendorProductId: undefined,
      productUrl: undefined,
      ...(unit ? { unit: unit.code } : {}),
    }))
  }

  // Request as offer, matched like Excel rows.
  async function copyRequestToOffer() {
    setCopyMessage(null)
    setMissing(null)
    setCopying(true)
    const edits = offerEdits.current
    try {
      const request = requestedText()
      // Same matcher as the Excel import.
      const res = await itemsApi.matchRows(
        [copyRow(form.requestedImpa, request, form.qty, form.unit)],
        { clientId },
      )
      if (offerEdits.current !== edits) return
      const row = res.rows[0]
      if (!row?.matched) {
        // Import saw sibling rows.
        const imported = request === initialLine?.requestedName ? initialLine.newName : undefined
        setMissing({
          name: imported || row?.newName || singleLine(request),
          impaCode: normalizeImpa(form.requestedImpa),
        })
        setCopyMessage({
          text: "Produk request belum ada di katalog. Cari di Nama Produk Offer atau buat produk baru.",
          ok: false,
        })
        return
      }
      pickProduct(matchedCatalog(row.matched))
      setCopyMessage({ text: copyNote(row.source, row.review), ok: true })
    } catch (err) {
      setCopyMessage({ text: errorMessage(err, "Gagal menyalin produk request."), ok: false })
    } finally {
      setCopying(false)
    }
  }

  // Unoffered request matches once.
  const autoCopied = useRef(false)
  useEffect(() => {
    if (autoCopied.current) return
    autoCopied.current = true
    const unoffered = initialLine && initialLine.itemId === undefined && !po
    if (unoffered && isRequestFilled && requestImpaError === null) void copyRequestToOffer()
  })

  return (
    <>
      <div className={productNew || showVendorNew ? "hidden" : ""}>
        <Modal
          title={DIALOG_TITLE[docKind][initialLine ? "edit" : "add"]}
          onClose={handleCancel}
          footer={
            <>
              {allowIncomplete
                ? isQtyFilled &&
                  isLineIncomplete && (
                    <span className="flex-1 text-[13px] text-dark-600">
                      Belum lengkap. Tetap tersimpan di Draf dan dilengkapi sebelum dikirim.
                    </span>
                  )
                : isVendorFilled &&
                  !isSellingPriceValid && (
                    <span className="flex-1 text-[13px] text-error">
                      Harga jual harus lebih dari 0
                    </span>
                  )}
              <div className="flex gap-4 max-sm:w-full max-sm:*:flex-1 max-sm:*:px-4">
                <button type="button" className={ui.modalCancel} onClick={handleCancel}>
                  Batal
                </button>
                <button
                  type="button"
                  className={ui.modalSubmit}
                  onClick={handlePreSubmit}
                  disabled={!canSubmit || saving}
                >
                  {saving ? "Menyimpan..." : initialLine ? "Simpan Perubahan" : "Simpan Data"}
                </button>
              </div>
            </>
          }
        >
          <fieldset disabled={purchaseOnly} className="m-0 min-w-0 border-0 p-0">
            {purchaseOnly && (
              <p className="m-0 mb-2 text-[13px] text-dark-500">
                Produk dan jumlah mengikuti PO klien. Ubah harga beli dan vendor di bawah.
              </p>
            )}
            <IdentityCard
              form={form}
              onChange={handleChange}
              productCatalog={productCatalog}
              productMatches={productMatches}
              productOpen={productOpen}
              unitOptions={unitOptions}
              setOpenDropdown={setOpenDropdown}
              closeIfMatch={closeIfMatch}
              isProductFilled={isProductFilled}
              isUnitFilled={isUnitFilled}
              onAddProductNew={() => {
                setOpenDropdown(null)
                setProductNew({ name: "", impaCode: "" })
              }}
              onPickProduct={pickProduct}
              productFailure={productFailure}
              onCopyRequestToOffer={() => void copyRequestToOffer()}
              copying={copying}
              copyMessage={copyMessage}
              onCreateFromRequest={missing ? () => setProductNew(missing) : undefined}
              requestImpaError={requestImpaError}
              offerCodeEditable={po}
              offerCodeError={offerCodeError}
              offerHint={hint}
            />
          </fieldset>

          <VendorPriceCard
            form={form}
            onChange={handleChange}
            onPickVendor={pickVendor}
            onPickHistoryPrice={pickHistoryPrice}
            vendorMatches={vendorMatches}
            exactVendor={exactVendor}
            vendorOpen={vendorOpen}
            priceHistoryOptions={priceHistoryOptions}
            setOpenDropdown={setOpenDropdown}
            closeIfMatch={closeIfMatch}
            isQtyFilled={isQtyFilled}
            canPickVendor={canPickVendor}
            isVendorFilled={pricesUnlocked}
            profit={profit}
            profitPct={profitPct}
            pricing={pricing}
            vendorFailure={vendorFailure}
            historyFailure={historyFailure}
            recommendationFailure={recommendationFailure}
            onAddVendorNew={() => {
              setOpenDropdown(null)
              setNewVendorForm(EMPTY_VENDOR_FORM)
              setNewVendorError(null)
              setShowVendorNew(true)
            }}
            costError={costRefused ? COST_REQUIRED_ERROR : undefined}
            costWarning={oddCost}
            costExpiredOn={form.costPrice.trim() === "" ? expired.cost : undefined}
            sellingExpiredOn={toNum(form.sellingPrice) === 0 ? expired.selling : undefined}
            linkUrl={linkUrl}
            onLinkChange={
              storeLinks ? (url) => setForm((prev) => ({ ...prev, productUrl: url })) : undefined
            }
          />

          {!po && (
            <div className={ui.modalSection}>
              <div className={ui.field}>
                <label htmlFor={noteId} className={ui.fieldLabel}>
                  Note Internal <span className={optionalCls}>(Opsional)</span>
                </label>
                <textarea
                  id={noteId}
                  className={`${ui.fieldInput} min-h-20 font-sans`}
                  maxLength={500}
                  placeholder="Misalnya spesifikasi yang harus dicek saat pembelian"
                  aria-describedby={`${noteId}-hint`}
                  value={form.internalNote ?? ""}
                  onChange={(e) => handleChange("internalNote", e.target.value)}
                />
                <p id={`${noteId}-hint`} className="m-0 text-[13px] text-dark-600">
                  Hanya untuk tim. Tidak dicetak di PDF klien dan tampil lagi saat pembelian.
                </p>
              </div>
            </div>
          )}
        </Modal>
      </div>

      {/* Mounted per open, fresh. */}
      {productNew && (
        <ProductCreateModal
          open
          initial={productNew}
          onOpenChange={(o) => {
            if (!o) setProductNew(null)
          }}
          onSuccess={(data) => {
            // Offer the created item itself.
            pickProduct({ id: data.id, impaCode: data.impaCode, name: data.name })
            if (data.unit) handleChange("unit", data.unit)
            setProductNew(null)
          }}
          onPickExisting={(item) => {
            // Typed code's holder, as a pick.
            pickProduct(item)
            setProductNew(null)
          }}
          renames={storeLinks}
        />
      )}

      <VendorAddModal
        open={showVendorNew}
        form={newVendorForm}
        onChange={setNewVendorForm}
        onClose={() => setShowVendorNew(false)}
        onSubmit={submitNewVendor}
        isSaving={newVendorSaving}
        error={newVendorError}
      />

      <PriceConfirmModal
        open={showConfirm}
        onCancel={() => setShowConfirm(false)}
        onConfirm={() => void executeSubmit()}
        isCostChanged={isCostChanged}
        isSellingChanged={isSellingChanged}
        initialCost={initialPrices.cost}
        initialSelling={initialPrices.selling}
        currentCost={currentCost}
        currentSelling={currentSelling}
      />
    </>
  )
}
