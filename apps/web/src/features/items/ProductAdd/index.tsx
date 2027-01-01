import { useEffect, useId, useMemo, useRef, useState } from "react"
import Modal from "@/components/shared/Modal"
import { optionalCls } from "@/features/clients/ClientAdd/helpers"
import * as itemsApi from "@/features/items/api"
import { costMissing, findVendorByName, ZERO_COST_ERROR } from "@/features/items/helpers"
import {
  useActiveVendorOptions,
  useItemPriceHistory,
  useItemSearchAdvanced,
  useItems,
  useItemVendors,
  useLineRecommendation,
} from "@/features/items/hooks"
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
import { keepLines, oneLine } from "@/lib/one-line"
import { INLINE_LOOKUP } from "@/lib/query-client"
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
import {
  type CatalogItem,
  type DropdownKey,
  EMPTY_VENDOR_FORM,
  type HistorisOption,
  INITIAL_FORM,
  type NewVendorForm,
  type ProductAddFormData,
  type ProductAddInitialData,
  type VendorOption,
} from "./helpers"
import IdentityCard from "./IdentityCard"
import PriceConfirmModal from "./PriceConfirmModal"
import VendorAddModal from "./VendorAddModal"
import VendorPriceCard from "./VendorPriceCard"

type ProductAddProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  // False keeps the dialog and its input
  onSuccess?: (data: ProductAddFormData & { profit: number }) => undefined | Promise<boolean>
  initialData?: ProductAddInitialData | null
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

type NewProductSeed = { nama: string; kode: string }

// Rp0 means never priced.
function knownPrice(price: number | null | undefined): number | null {
  return price !== undefined && price !== null && price > 0 ? price : null
}

// Form from the saved line.
function formFrom(initialData: ProductAddInitialData): ProductAddFormData {
  return {
    requestedKodeImpa: initialData.requestedKodeImpa ?? initialData.kodeImpa ?? "",
    // An input drops line breaks.
    requestedNama: oneLine(initialData.requestedNama ?? initialData.nama ?? ""),
    kodeImpa: initialData.kodeImpa,
    nama: oneLine(initialData.nama),
    jumlahProduk: String(initialData.jumlah),
    satuan: initialData.satuan,
    namaVendor: initialData.vendor,
    hargaBeli: moneyFromStored(initialData.hargaBeli),
    hargaJual: moneyFromStored(initialData.hargaJual),
    itemId: initialData.itemId,
    requestedItemId: initialData.requestedItemId,
    vendorProductId: initialData.vendorProductId,
    vendorId: initialData.vendorId,
    productUrl: initialData.productUrl,
    internalNote: initialData.internalNote,
  }
}

// Pickable before the vendor lists load.
function savedVendors(initialData: ProductAddInitialData | null | undefined): VendorOption[] {
  if (!initialData?.vendor || initialData.vendorId === undefined) return []
  return [
    {
      nama: initialData.vendor,
      harga: initialData.hargaBeli ?? 0,
      vendorId: initialData.vendorId,
      vendorProductId: initialData.vendorProductId,
    },
  ]
}

// The open dialog itself.
function ProductAddDialog({
  onOpenChange,
  onSuccess,
  initialData,
  clientId,
  allowIncomplete = false,
  docKind = "quotation",
  pricing = true,
  purchaseOnly = false,
  storeLinks = false,
}: Omit<ProductAddProps, "open">) {
  const [form, setForm] = useState<ProductAddFormData>(() =>
    initialData ? formFrom(initialData) : INITIAL_FORM,
  )
  const noteId = useId()
  const [openDropdown, setOpenDropdown] = useState<DropdownKey | null>(null)

  const [initialPrices, setInitialPrices] = useState<{ beli: number | null; jual: number | null }>(
    () => ({ beli: knownPrice(initialData?.hargaBeli), jual: knownPrice(initialData?.hargaJual) }),
  )
  const [showConfirm, setShowConfirm] = useState(false)
  const [saving, setSaving] = useState(false)
  // Quote dates of emptied prices
  const [expired, setExpired] = useState<{ beli?: string; jual?: string }>({})

  const [pickedItemId, setPickedItemId] = useState<number | null>(initialData?.itemId ?? null)
  // Item whose defaults are still to apply
  const [autofillFor, setAutofillFor] = useState<number | null>(null)
  // Vendor and prices at the pick
  const autofillBase = useRef<AutofillBase>({ namaVendor: "", hargaBeli: "", hargaJual: "" })
  const [extraVendors, setExtraVendors] = useState<VendorOption[]>(() => savedVendors(initialData))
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
  const satuanOptions = useMemo(() => unitChoices(units, form.satuan), [units, form.satuan])

  // One box searches name or code.
  const productQueryRaw = form.nama.trim()
  const productQueryDebounced = useDebouncedValue(productQueryRaw, 250)
  // Never offer a deactivated product.
  const productSearch = useItemSearchAdvanced(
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
        kode: h.impaCode ?? "",
        nama: h.name,
        defaultUnitId: h.defaultUnitId,
        stock: stockText(h.stock),
      }))
    }
    return (itemsAll?.rows ?? []).map((r) => ({
      id: r.id,
      kode: r.impaCode ?? "",
      nama: r.name,
      defaultUnitId: r.defaultUnitId,
    }))
  }, [productQueryDebounced, searchResp, itemsAll])

  const itemVendors = useItemVendors(pickedItemId ?? undefined)
  const unitId = units?.find((u) => u.code === form.satuan)?.id
  // The product in this unit
  const hintRec = useLineRecommendation(form.itemId, clientId, unitId).data
  const variantId = hintRec?.productUnitCode ? hintRec.offerItemId : undefined
  const variantVendors = useItemVendors(variantId === pickedItemId ? undefined : variantId)
  const vendorRows = itemVendors.data
  // Every active vendor is searchable.
  const vendorQueryDebounced = useDebouncedValue(form.namaVendor.trim(), 250)
  const vendorSearchQuery = useActiveVendorOptions(vendorQueryDebounced)
  const vendorSearch = vendorSearchQuery.data
  const vendorOptions: VendorOption[] = useMemo(() => {
    const remote = (variantVendors.data ?? []).map(linkedVendorOption)
    const known = new Set(remote.map((v) => v.vendorId))
    remote.push(...(vendorRows ?? []).filter((r) => !known.has(r.vendorId)).map(linkedVendorOption))
    const sameItem = pickedItemId === (initialData?.itemId ?? null)
    return mergeVendorOptions(
      withSavedVendors(remote, extraVendors, sameItem),
      vendorSearch?.rows ?? [],
    )
  }, [vendorRows, variantVendors.data, extraVendors, vendorSearch, pickedItemId, initialData])

  // Apply the recommendation once per pick.
  const recommendationQuery = useLineRecommendation(autofillFor ?? undefined, clientId)
  const recommendation = recommendationQuery.data
  // Offer stock and last purchase
  const hint =
    hintRec?.itemId === form.itemId
      ? offerHint(
          hintRec,
          form.namaVendor === hintRec?.vendorName &&
            toNum(form.hargaBeli) === toNum(hintRec?.costPrice),
        )
      : ""
  const savedKind = form.itemId === initialData?.itemId ? initialData?.kind : undefined
  const kind = hintRec?.itemId === form.itemId ? hintRec?.kind : savedKind
  // An unknown kind waits for the server.
  const kindKnown = form.itemId === undefined || kind !== undefined
  const zeroCost =
    kindKnown && form.hargaBeli.trim() !== "" && costMissing(toNum(form.hargaBeli), kind)
  const otherUnit = hintRec?.productUnitCode
  const oddCost = costWarning(
    toNum(form.hargaBeli),
    storedCosts(otherUnit ? variantVendors.data : vendorRows),
    form.satuan,
    otherUnit ? { code: otherUnit, costs: storedCosts(vendorRows) } : undefined,
  )
  useEffect(() => {
    if (autofillFor === null || recommendation === undefined) return
    if (recommendation && recommendation.itemId === autofillFor) {
      const fields = recommendationFields(recommendation)
      const { form: next, applied } = applyUntouched(form, autofillBase.current, fields)
      setForm(next)
      setInitialPrices((prev) => ({
        beli: applied.beli ? knownPrice(Number(next.hargaBeli)) : prev.beli,
        jual: applied.jual ? knownPrice(Number(next.hargaJual)) : prev.jual,
      }))
      setExpired((prev) => ({
        beli: applied.beli ? recommendation.costExpiredOn : prev.beli,
        jual: applied.jual ? recommendation.sellingExpiredOn : prev.jual,
      }))
    }
    setAutofillFor(null)
  }, [autofillFor, recommendation, form])

  const priceHistory = useItemPriceHistory(pricing ? (pickedItemId ?? undefined) : undefined, 10)
  const priceHistoryRows = priceHistory.data
  const historisOptions: HistorisOption[] = useMemo(
    () =>
      (priceHistoryRows ?? []).map((r) => ({
        keterangan: `${r.quotationNo} - ${r.clientName}`,
        harga: Number(r.sellingPrice) || 0,
      })),
    [priceHistoryRows],
  )

  const createVendor = useCreateVendor()

  const productOpen = openDropdown === "product"
  const vendorOpen = openDropdown === "vendor"

  const hargaBeliVal = toNum(form.hargaBeli)
  const profit = toNum(form.hargaJual) - hargaBeliVal
  const profitPct = formatPercent(hargaBeliVal > 0 ? (profit / hargaBeliVal) * 100 : 0)

  const po = docKind === "po"
  const isRequestFilled = form.requestedNama.trim().length > 0
  // A PO line is named by its offer.
  const isNamed = po ? form.nama.trim().length > 0 : isRequestFilled
  const requestImpaError = impaCodeError(form.requestedKodeImpa)
  const offerCodeError = po ? impaCodeError(form.kodeImpa) : null
  // Drafts open unit and qty on request.
  const isProductFilled = form.nama.trim().length > 0 || (allowIncomplete && isRequestFilled)
  const isSatuanFilled = isProductFilled && form.satuan.trim().length > 0
  // Purchase-only edit never waits on product.
  const isJumlahFilled = purchaseOnly || (isSatuanFilled && form.jumlahProduk.trim().length > 0)
  // A vendor links only a catalog offer.
  const hasOffer = purchaseOnly || form.itemId !== undefined
  const canPickVendor = isJumlahFilled && hasOffer
  const exactVendor = vendorOptions.find((v) => v.nama === form.namaVendor)
  const isVendorFilled = canPickVendor && exactVendor !== undefined
  const isHargaJualValid = !pricing || toNum(form.hargaJual) > 0
  // Typed link, else the stored one.
  const linkUrl = form.productUrl ?? exactVendor?.storeUrl ?? ""
  const linkValid = !storeLinks || !exactVendor || productUrlError(linkUrl) === null
  // A typed vendor must be an option.
  const vendorTyped = form.namaVendor.trim().length > 0
  const isLineIncomplete = !exactVendor || !isHargaJualValid
  const canSubmit =
    requestImpaError === null &&
    offerCodeError === null &&
    linkValid &&
    !zeroCost &&
    (allowIncomplete
      ? isNamed && isJumlahFilled && (!vendorTyped || (exactVendor !== undefined && hasOffer))
      : isNamed && isVendorFilled && isHargaJualValid)
  const pricesUnlocked = allowIncomplete ? isJumlahFilled : isVendorFilled

  function handleChange(field: keyof ProductAddFormData, value: string) {
    // Typed request drops the catalog pick.
    if (field === "requestedNama" || field === "requestedKodeImpa") {
      setForm((prev) => ({ ...prev, [field]: value, requestedItemId: undefined }))
      setCopyMessage(null)
      setMissing(null)
      return
    }
    // Typed offer drops the picked code.
    // A PO line keeps its own code.
    if (field === "nama") {
      setForm((prev) => ({ ...prev, nama: value, kodeImpa: po ? prev.kodeImpa : "" }))
      return
    }
    // A typed link belongs to one vendor.
    if (field === "namaVendor") {
      setForm((prev) => ({ ...prev, namaVendor: value, productUrl: undefined }))
      return
    }
    setForm((prev) => ({ ...prev, [field]: value }))
  }

  function closeIfMatch(key: DropdownKey) {
    setOpenDropdown((d) => (d === key ? null : d))
  }

  // The client's lines, unless edited.
  function requestedText() {
    return keepLines(form.requestedNama, initialData?.requestedNama)
  }

  function handlePreSubmit() {
    if (!canSubmit || saving) return

    const currentBeli = toNum(form.hargaBeli)
    const currentJual = toNum(form.hargaJual)

    const isBeliChanged = initialPrices.beli !== null && currentBeli !== initialPrices.beli
    const isJualChanged =
      pricing && initialPrices.jual !== null && currentJual !== initialPrices.jual

    if (isBeliChanged || isJualChanged) {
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
    const typedForm = { ...form, requestedNama: requestedText(), kind }
    const data = exactVendor
      ? {
          ...typedForm,
          vendorId: exactVendor.vendorId,
          vendorProductId: exactVendor.vendorProductId,
          productUrl,
        }
      : {
          ...typedForm,
          namaVendor: "",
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

  const vendorQuery = form.namaVendor.trim().toLowerCase()
  const vendorMatches = vendorQuery
    ? vendorOptions.filter((v) => v.nama.toLowerCase().includes(vendorQuery))
    : vendorOptions

  const currentBeli = toNum(form.hargaBeli)
  const currentJual = toNum(form.hargaJual)
  const isBeliChanged = initialPrices.beli !== null && currentBeli !== initialPrices.beli
  const isJualChanged = pricing && initialPrices.jual !== null && currentJual !== initialPrices.jual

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
      namaVendor: v.nama,
      hargaBeli: stale ? "" : v.harga > 0 ? String(v.harga) : prev.hargaBeli,
      vendorId: v.vendorId,
      vendorProductId: v.vendorProductId,
      productUrl: undefined,
    }))
    if (v.harga > 0 || stale)
      setInitialPrices((prev) => ({ ...prev, beli: stale ? null : v.harga }))
    setExpired((prev) => ({ ...prev, beli: v.expiredOn }))
    setOpenDropdown(null)
  }

  function pickHistoris(harga: number) {
    handleChange("hargaJual", String(harga))
    setInitialPrices((prev) => ({ ...prev, jual: harga }))
    setOpenDropdown(null)
  }

  // Reuse an active same-name vendor.
  async function submitNewVendor() {
    const name = newVendorForm.nama.trim()
    if (!name || newVendorSaving) return
    const harga = toNum(newVendorForm.harga)
    setNewVendorError(null)
    setNewVendorSaving(true)
    try {
      const existing = await vendorsApi.list({ q: name, isActive: true, limit: 20 })
      const vendor =
        findVendorByName(existing.rows, name) ??
        (await createVendor.mutateAsync({
          name,
          contactName: newVendorForm.narahubung.trim() || undefined,
          phone: newVendorForm.telepon.trim() || undefined,
          email: newVendorForm.email.trim() || undefined,
          storeUrl: newVendorForm.link.trim() || undefined,
        }))
      const newVendor: VendorOption = { nama: vendor.name, harga, vendorId: vendor.id }
      setExtraVendors((prev) =>
        prev.some((v) => v.vendorId === newVendor.vendorId) ? prev : [...prev, newVendor],
      )
      setForm((prev) => ({
        ...prev,
        namaVendor: newVendor.nama,
        hargaBeli: harga > 0 ? String(harga) : prev.hargaBeli,
        vendorId: newVendor.vendorId,
        vendorProductId: undefined,
        productUrl: undefined,
      }))
      if (harga > 0) setInitialPrices((prev) => ({ ...prev, beli: harga }))
      setShowVendorNew(false)
    } catch (err) {
      setNewVendorError(errorMessage(err, "Gagal menyimpan vendor."))
    } finally {
      setNewVendorSaving(false)
    }
  }

  // A pick fills offer code and name.
  function pickProduct(item: CatalogItem) {
    setMissing(null)
    setCopyMessage(null)
    setPickedItemId(item.id ?? null)
    setAutofillFor(item.id ?? null)
    // Pick clears the vendor, prices stay.
    autofillBase.current = { namaVendor: "", hargaBeli: form.hargaBeli, hargaJual: form.hargaJual }
    const unit =
      item.defaultUnitId && units ? units.find((u) => u.id === item.defaultUnitId) : undefined
    setForm((prev) => ({
      ...prev,
      itemId: item.id,
      kodeImpa: item.kode,
      nama: item.nama,
      namaVendor: "",
      vendorId: undefined,
      vendorProductId: undefined,
      productUrl: undefined,
      ...(unit ? { satuan: unit.code } : {}),
    }))
  }

  // Request as offer, matched like Excel rows.
  async function copyRequestToOffer() {
    setCopyMessage(null)
    setMissing(null)
    setCopying(true)
    try {
      const request = requestedText()
      // Same matcher as the Excel import.
      const res = await itemsApi.matchRows(
        [copyRow(form.requestedKodeImpa, request, form.jumlahProduk, form.satuan)],
        { clientId },
      )
      const row = res.rows[0]
      if (!row?.matched) {
        // Import saw sibling rows.
        const imported = request === initialData?.requestedNama ? initialData.newName : undefined
        setMissing({
          nama: imported || row?.newName || oneLine(request),
          kode: normalizeImpa(form.requestedKodeImpa),
        })
        setCopyMessage({
          text: "Produk request belum ada di katalog. Cari di Nama Produk Offer atau buat produk baru.",
          ok: false,
        })
        return
      }
      pickProduct(matchedCatalog(row.matched))
      setCopyMessage({ text: copyNote(row.source), ok: true })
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
    const unoffered = initialData && initialData.itemId === undefined && !po
    if (unoffered && isRequestFilled && requestImpaError === null) void copyRequestToOffer()
  })

  return (
    <>
      <div className={productNew || showVendorNew ? "hidden" : ""}>
        <Modal
          title={DIALOG_TITLE[docKind][initialData ? "edit" : "add"]}
          onClose={handleCancel}
          footer={
            <>
              {allowIncomplete
                ? isJumlahFilled &&
                  isLineIncomplete && (
                    <span className="flex-1 text-[12px] text-dark-600">
                      Belum lengkap. Tetap tersimpan di Draf dan dilengkapi sebelum dikirim.
                    </span>
                  )
                : isVendorFilled &&
                  !isHargaJualValid && (
                    <span className="flex-1 text-[12px] text-error">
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
                  {saving ? "Menyimpan..." : initialData ? "Simpan Perubahan" : "Simpan Data"}
                </button>
              </div>
            </>
          }
        >
          <fieldset disabled={purchaseOnly} className="m-0 min-w-0 border-0 p-0">
            {purchaseOnly && (
              <p className="m-0 mb-2 text-xs text-dark-500">
                Produk dan jumlah mengikuti PO klien. Ubah harga beli dan vendor di bawah.
              </p>
            )}
            <IdentityCard
              form={form}
              onChange={handleChange}
              productCatalog={productCatalog}
              productMatches={productMatches}
              productOpen={productOpen}
              satuanOptions={satuanOptions}
              setOpenDropdown={setOpenDropdown}
              closeIfMatch={closeIfMatch}
              isProductFilled={isProductFilled}
              isSatuanFilled={isSatuanFilled}
              onAddProductNew={() => {
                setOpenDropdown(null)
                setProductNew({ nama: "", kode: "" })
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
            onPickHistoris={pickHistoris}
            vendorMatches={vendorMatches}
            exactVendor={exactVendor}
            vendorOpen={vendorOpen}
            historisOptions={historisOptions}
            setOpenDropdown={setOpenDropdown}
            closeIfMatch={closeIfMatch}
            isJumlahFilled={isJumlahFilled}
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
            costError={zeroCost ? ZERO_COST_ERROR : undefined}
            costWarning={oddCost}
            costExpiredOn={form.hargaBeli.trim() === "" ? expired.beli : undefined}
            sellingExpiredOn={toNum(form.hargaJual) === 0 ? expired.jual : undefined}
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
                <p id={`${noteId}-hint`} className="m-0 text-xs text-dark-600">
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
            pickProduct({ id: data.id, kode: data.kode, nama: data.nama })
            if (data.satuan) handleChange("satuan", data.satuan)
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
        isBeliChanged={isBeliChanged}
        isJualChanged={isJualChanged}
        initialBeli={initialPrices.beli}
        initialJual={initialPrices.jual}
        currentBeli={currentBeli}
        currentJual={currentJual}
      />
    </>
  )
}
