import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { ProductAddForm } from "@/features/items/ProductAdd/productAddForm"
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
  // The new line goes above it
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

  const [shippingAddress, setShippingAddress] = useState("")
  const [shippingTime, setShippingTime] = useState("")
  const [shippingCost, setShippingCost] = useState("")

  const [paymentTerms, setPaymentTerms] = useState("")
  const [validityDays, setValidityDays] = useState("")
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
    paymentTerms,
    validityDays,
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

  function saveProduct(data: ProductAddForm) {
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

  // Header as last read
  const lastSeed = useRef<WizardSeed | null>(null)

  // Setting outright drops removed lines.
  const seed = useCallback((s: WizardSeed) => {
    lastSeed.current = s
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
    setValidityDays(s.validityDays)
    setPaymentTerms(s.paymentTerms)
    setClientRefNo(s.clientRefNo)
  }, [])

  // Typed fields stay, others follow.
  const syncFromServer = useCallback((s: WizardSeed) => {
    const was = lastSeed.current ?? s
    lastSeed.current = s
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
    // Equal steps keep their identity.
    const follow = <T>(set: (next: (cur: T) => T) => void, before: T, now: T) =>
      set((cur) => (same(cur, before) && !same(before, now) ? now : cur))
    if (s.selectedContactId !== storedContact.current) setSelectedContactId(s.selectedContactId)
    storedContact.current = s.selectedContactId
    setSelectedClient(s.selectedClient)
    setProducts(s.products)
    follow(setDiscountPct, was.discountPct, s.discountPct)
    follow(setDiscountSteps, was.discountSteps, s.discountSteps)
    follow(setPpnEnabled, was.ppnEnabled, s.ppnEnabled)
    follow(setShippingPpn, was.shippingPpn, s.shippingPpn)
    follow(setShippingAddress, was.shippingAddress, s.shippingAddress)
    follow(setShippingTime, was.shippingTime, s.shippingTime)
    follow(setShippingCost, was.shippingCost, s.shippingCost)
    follow(setValidityDays, was.validityDays, s.validityDays)
    follow(setPaymentTerms, was.paymentTerms, s.paymentTerms)
    follow(setClientRefNo, was.clientRefNo, s.clientRefNo)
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
