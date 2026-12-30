import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { ProductAddFormData } from "@/features/items/ProductAdd/helpers"
import { unitIndex } from "@/features/units/match"
import type { StepValue } from "@/lib/format"
import type { UnitRow } from "@/types/api"
import { countInvalidQty, linesToComplete, qtyErrorIndexes, qtyErrorsById } from "./lines"
import {
  countUnknownUnits,
  linesToFix,
  moveLine,
  type ProductItem,
  upsertProduct,
  type WizardSeed,
  wizardGates,
  wizardSummary,
} from "./wizard"

// Shared by QuotationAdd and QuotationEdit.
export function useQuotationWizard(units: UnitRow[] | undefined, pricing = true) {
  const [step, setStep] = useState(1)

  const [selectedClient, setSelectedClient] = useState("")
  const [selectedContactId, setSelectedContactId] = useState<number | undefined>(undefined)

  const [showProductAdd, setShowProductAdd] = useState(false)
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null)
  // Line the new one goes above
  const [insertBefore, setInsertBefore] = useState<number | undefined>(undefined)
  const [showDiscountModal, setShowDiscountModal] = useState(false)
  const [discountPct, setDiscountPct] = useState<number>(0)
  // Stacked steps, else null
  const [discountSteps, setDiscountSteps] = useState<StepValue[] | null>(null)
  const [ppnEnabled, setPpnEnabled] = useState(true)
  const [shippingPpn, setShippingPpn] = useState(true)

  const [products, setProducts] = useState<ProductItem[]>([])
  const [prodPageSize, setProdPageSize] = useState(5)
  const [prodPage, setProdPage] = useState(1)
  const [isRowDropdownOpen, setIsRowDropdownOpen] = useState(false)

  const [shippingAddress, setShippingAddress] = useState("")
  const [shippingTime, setShippingTime] = useState("")
  const [shippingCost, setShippingCost] = useState("")

  const [jatuhTempo, setJatuhTempo] = useState("")
  const [berlakuSampai, setBerlakuSampai] = useState("")
  const [clientRefNo, setClientRefNo] = useState("")

  const [qtyFail, setQtyFail] = useState<{
    lines: ProductItem[]
    byId: Record<number, string>
  } | null>(null)

  // Typing an address must not wipe days.
  const hasShippingTime = shippingTime.trim().length > 0
  useEffect(() => {
    if (!hasShippingTime) setShippingCost("")
  }, [hasShippingTime])

  const gates = wizardGates({
    shippingAddress,
    shippingTime,
    jatuhTempo,
    berlakuSampai,
    productCount: products.length,
  })
  const summary = wizardSummary(
    products,
    discountPct,
    shippingCost,
    ppnEnabled,
    shippingPpn,
    discountSteps,
  )
  const unitByText = useMemo(() => unitIndex(units), [units])

  function deleteProduct(id: number) {
    setProducts((prev) => prev.filter((p) => p.id !== id))
  }

  // Prices stay, so unmarking restores them.
  function toggleNoOffer(id: number) {
    setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, noOffer: !p.noOffer } : p)))
  }

  // Absent counts as checked.
  function toggleChecked(id: number) {
    setProducts((prev) =>
      prev.map((p) => (p.id === id ? { ...p, checked: p.checked === false } : p)),
    )
  }

  function saveProduct(data: ProductAddFormData) {
    setProducts((prev) => upsertProduct(prev, editingProduct, data, insertBefore))
    setEditingProduct(null)
  }

  function insertProduct(before: number) {
    setEditingProduct(null)
    setInsertBefore(before)
    setShowProductAdd(true)
  }

  function moveProduct(id: number, position: number) {
    setProducts((prev) => moveLine(prev, id, position))
  }

  // Closing drops the edited line.
  function setProductAddOpen(open: boolean) {
    setShowProductAdd(open)
    if (open) return
    setEditingProduct(null)
    setInsertBefore(undefined)
  }

  // Last stored contact.
  const storedContact = useRef<number | undefined>(undefined)

  // Setting outright drops removed lines.
  const seed = useCallback((s: WizardSeed) => {
    storedContact.current = s.selectedContactId
    setSelectedClient(s.selectedClient)
    setSelectedContactId(s.selectedContactId)
    setDiscountPct(s.discountPct)
    setDiscountSteps(s.discountSteps)
    setPpnEnabled(s.ppnEnabled)
    setShippingPpn(s.shippingPpn)
    setProducts(s.products)
    setProdPage(1)
    setShippingAddress(s.shippingAddress)
    setShippingTime(s.shippingTime)
    setShippingCost(s.shippingCost)
    setBerlakuSampai(s.berlakuSampai)
    setJatuhTempo(s.jatuhTempo)
    setClientRefNo(s.clientRefNo)
  }, [])

  // Header follows only when not editing.
  const syncFromServer = useCallback((s: WizardSeed, header: boolean) => {
    if (s.selectedContactId !== storedContact.current) setSelectedContactId(s.selectedContactId)
    storedContact.current = s.selectedContactId
    setSelectedClient(s.selectedClient)
    setProducts(s.products)
    if (!header) return
    setDiscountPct(s.discountPct)
    setDiscountSteps(s.discountSteps)
    setPpnEnabled(s.ppnEnabled)
    setShippingPpn(s.shippingPpn)
    setShippingAddress(s.shippingAddress)
    setShippingTime(s.shippingTime)
    setShippingCost(s.shippingCost)
    setBerlakuSampai(s.berlakuSampai)
    setJatuhTempo(s.jatuhTempo)
    setClientRefNo(s.clientRefNo)
  }, [])

  // Server qty errors, per line.
  function recordQtyFailure(err: unknown) {
    setQtyFail({ lines: products, byId: qtyErrorsById(products, qtyErrorIndexes(err)) })
  }

  const unknownUnits = countUnknownUnits(products, unitByText)

  return {
    step,
    setStep,
    isNextDisabled: step === 1 && selectedClient === "",
    selectedClient,
    setSelectedClient,
    selectedContactId,
    setSelectedContactId,
    showProductAdd,
    setShowProductAdd,
    setProductAddOpen,
    editingProduct,
    setEditingProduct,
    showDiscountModal,
    setShowDiscountModal,
    discountPct,
    ppnEnabled,
    setPpnEnabled,
    shippingPpn,
    setShippingPpn,
    setDiscountPct,
    discountSteps,
    setDiscountSteps,
    products,
    setProducts,
    deleteProduct,
    toggleNoOffer,
    toggleChecked,
    saveProduct,
    insertBefore,
    insertProduct,
    moveProduct,
    prodPageSize,
    setProdPageSize,
    prodPage,
    setProdPage,
    isRowDropdownOpen,
    setIsRowDropdownOpen,
    shippingAddress,
    setShippingAddress,
    shippingTime,
    setShippingTime,
    shippingCost,
    setShippingCost,
    jatuhTempo,
    setJatuhTempo,
    berlakuSampai,
    setBerlakuSampai,
    clientRefNo,
    setClientRefNo,
    gates,
    summary,
    unitByText,
    unknownUnits,
    unitsOk: unknownUnits === 0,
    invalidQty: countInvalidQty(products),
    // Named lines for the summary
    fixLines: linesToFix(products, unitByText),
    unsentLines: linesToComplete(products, pricing),
    // Errors apply only to their lines.
    qtyErrors: qtyFail?.lines === products ? qtyFail.byId : {},
    recordQtyFailure,
    seed,
    syncFromServer,
  }
}
