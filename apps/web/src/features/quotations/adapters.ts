import { storedCost } from "@/features/items/itemKinds"
import type {
  LineAuthor,
  ProductRow,
  QuotationView,
  ShippingRow,
} from "@/features/quotations/types"
import { formatDate, formatDateTime, formatRupiah, toNum } from "@/lib/format"
import type {
  QuotationDetail as ApiQuotationDetail,
  QuotationItemRow as ApiQuotationItem,
  QuotationListRow as ApiQuotationRow,
  QuotationStatusEvent as ApiStatusEvent,
  QuotationItemInput,
} from "@/types/api"
import { filedLines } from "./discount"
import { parseQty, requestedCode } from "./lines"
import { lineUnitProfit } from "./QuotationDetail/lineProfit"
import type { QuotationRow } from "./QuotationList/quotationRow"
import { quotationStatusLabel } from "./status"
import type { ProductItem } from "./wizard"

// Same-status rows show their note.
export function historyAction(ev: ApiStatusEvent): string {
  const to = quotationStatusLabel(ev.toStatus)
  if (!ev.fromStatus) return `Dibuat sebagai ${to}`
  if (ev.fromStatus === ev.toStatus) return ev.note || to
  const move = `${quotationStatusLabel(ev.fromStatus)} menjadi ${to}`
  return ev.note ? `${move}: ${ev.note}` : move
}

// No acting user reads Sistem.
export function historyDate(ev: ApiStatusEvent): string {
  const date = formatDateTime(ev.changedAt)
  return `${date} · ${ev.changedByName ?? "Sistem"}`
}

// Offered item, else the request.
function offered(it: ApiQuotationItem): { impaCode: string; name: string } {
  return {
    impaCode: it.offeredImpa ?? it.requestedImpa ?? "",
    name: it.offeredName ?? it.requestedName,
  }
}

function lineAuthors(it: ApiQuotationItem): { createdBy: LineAuthor; editedBy?: LineAuthor } {
  return {
    createdBy: { name: it.createdByName, at: it.createdAt },
    editedBy:
      it.editedByName !== undefined && it.editedAt !== undefined
        ? { name: it.editedByName, at: it.editedAt }
        : undefined,
  }
}

// Request kept for toItemInput.
export function toWizardProduct(
  it: ApiQuotationItem,
  fallbackId: number,
  unitName: string,
): ProductItem {
  const sell = Number(it.sellingPrice)
  const { impaCode, name } = offered(it)
  return {
    id: it.id ?? fallbackId,
    itemId: it.offeredItemId ?? it.requestedItemId,
    requestedItemId: it.requestedItemId,
    vendorId: it.vendorId,
    vendorProductId: it.vendorProductId,
    name,
    impaCode,
    requestedName: it.requestedName,
    requestedImpa: it.requestedImpa ?? "",
    vendor: it.vendorName ?? "",
    qty: parseQty(it.qty),
    unit: unitName,
    costPrice: storedCost(it.costPrice, it.offeredKind),
    kind: it.offeredKind,
    sellingPrice: Number.isFinite(sell) ? sell : 0,
    noOffer: it.itemType === "product" && !it.isAvailable ? true : undefined,
    checked: it.isChecked,
    internalNote: it.internalNote,
    ...lineAuthors(it),
  }
}

// Unsaved line for the summary.
export function toSummaryRow(p: ProductItem): ProductRow {
  return {
    lineId: p.id,
    impaCode: p.impaCode,
    name: p.name,
    requestedImpa: requestedCode(p),
    requestedName: p.requestedName || p.name,
    qty: p.qty,
    unit: p.unit,
    unitPrice: p.sellingPrice,
    unitProfit: p.sellingPrice - (p.costPrice ?? 0),
    costPrice: p.costPrice ?? undefined,
    vendor: p.vendor || undefined,
    noOffer: p.noOffer,
    internalNote: p.internalNote,
  }
}

// Shared by add and edit.
export function toItemInput(p: ProductItem, unitId: number, pricing = true): QuotationItemInput {
  const base = {
    requestedItemId: p.requestedItemId,
    requestedImpa: requestedCode(p) || undefined,
    requestedName: p.requestedName || p.name,
    offeredItemId: p.itemId,
    qty: String(p.qty),
    unitId,
    isChecked: p.checked,
    internalNote: p.internalNote,
  }
  if (p.noOffer) return { ...base, sellingPrice: "0", isAvailable: false }
  return {
    ...base,
    vendorProductId: p.vendorProductId,
    vendorId: p.vendorProductId === undefined ? p.vendorId : undefined,
    sellingPrice: pricing ? String(p.sellingPrice) : undefined,
    costPrice: p.costPrice === null ? undefined : String(p.costPrice),
    productUrl: p.productUrl,
  }
}

function toProductRow(
  it: ApiQuotationItem,
  unitName: string,
  pct: number,
  nominal: boolean,
): ProductRow {
  const sell = Number(it.sellingPrice)
  const cost = it.costPrice !== undefined ? Number(it.costPrice) : 0
  const { impaCode, name } = offered(it)
  return {
    itemId: it.offeredItemId ?? it.requestedItemId,
    lineId: it.id,
    impaCode,
    name,
    requestedImpa: it.requestedImpa ?? "",
    requestedName: it.requestedName,
    qty: Number(it.qty),
    unit: unitName,
    unitPrice: Number.isFinite(sell) ? sell : 0,
    unitProfit:
      Number.isFinite(sell) && Number.isFinite(cost)
        ? lineUnitProfit(
            sell,
            cost,
            pct,
            nominal ? { subtotal: toNum(it.subtotal), qty: Number(it.qty) } : undefined,
          )
        : 0,
    vendor: it.vendorName,
    vendorId: it.vendorId,
    productUrl: it.productUrl,
    vendorStoreUrl: it.vendorStoreUrl,
    noOffer: !it.isAvailable,
    internalNote: it.internalNote,
    ...lineAuthors(it),
  }
}

function toShipping(items: ApiQuotationItem[]): ShippingRow {
  const ship = items.find((i) => i.itemType === "shipping")
  if (!ship) return { name: "", deadline: "", unitPrice: 0 }
  const cost = Number(ship.sellingPrice)
  return {
    name: ship.requestedName,
    deadline: "",
    unitPrice: Number.isFinite(cost) ? cost : 0,
    address: ship.shipDestination,
    days: ship.shippingDays,
  }
}

// API detail to view model.
export function toQuotationView(
  api: ApiQuotationDetail,
  unitOf: (id?: number) => string,
): QuotationView {
  const products = api.items
    .filter((i) => i.itemType === "product")
    .map((i) => ({
      ...toProductRow(i, unitOf(i.unitId), toNum(api.discountPct), api.discountSteps !== undefined),
      // Only drafts await a check.
      unchecked: api.status === "draft" && !i.isChecked,
    }))
  const shipping = toShipping(api.items)
  const grandTotal = Number(api.grandTotal)
  const subtotal = Number(api.subtotal)
  const dpp = Number(api.otherTaxBase)
  const ppn = Number(api.ppnAmount)
  const totalDiscount = Number(api.totalDiscount)
  const discount = Number(api.discountPct)
  const status = quotationStatusLabel(api.status)
  return {
    id: String(api.id),
    seesSelling: api.grandTotal !== undefined,
    version: api.version,
    client: api.companyClientName,
    clientId: api.companyClientId,
    clientCard: {
      contactName: api.contactName,
      referenceNumber: api.clientRefNo,
    },
    createdAt: formatDateTime(api.createdAt),
    status,
    grandTotal: Number.isFinite(grandTotal) ? grandTotal : 0,
    subtotal: Number.isFinite(subtotal) ? subtotal : 0,
    otherTaxBase: Number.isFinite(dpp) ? dpp : 0,
    ppnAmount: Number.isFinite(ppn) ? ppn : 0,
    ppnEnabled: api.ppnEnabled,
    shippingPpn: api.shippingPpn,
    totalDiscount: Number.isFinite(totalDiscount) ? totalDiscount : 0,
    discountPct: Number.isFinite(discount) ? discount : 0,
    discounts: filedLines(
      Number.isFinite(discount) ? discount : 0,
      Number.isFinite(totalDiscount) ? totalDiscount : 0,
      api.discountSteps,
    ),
    products,
    shipping,
    history: api.history.map((ev) => ({
      date: historyDate(ev),
      action: historyAction(ev),
    })),
  }
}

// Money text, absent when hidden.
function moneyText(v: string | undefined): string | undefined {
  if (v === undefined) return undefined
  const n = Number(v)
  return Number.isFinite(n) ? formatRupiah(n) : v
}

// API row to table row.
export function toTableRow(api: ApiQuotationRow): QuotationRow {
  return {
    id: String(api.id),
    displayNo: api.quotationNo,
    client: api.companyName,
    clientId: api.companyClientId,
    date: formatDate(api.createdAt),
    totalCost: moneyText(api.totalCost),
    total: moneyText(api.grandTotal),
    status: quotationStatusLabel(api.status),
  }
}
