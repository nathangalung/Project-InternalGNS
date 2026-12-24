import type { ProductAddFormData } from "@/features/items/ProductAdd/helpers"
import { type LineProblem, qtyIssue } from "@/features/quotations/lines"
import { lineUnitProfit } from "@/features/quotations/QuotationDetail/helpers"
import type { ProductRow, ShippingRow } from "@/features/quotations/types"
import { nextLineId, type ProductItem, productFields } from "@/features/quotations/wizard"
import { resolveUnit, type UnitIndex } from "@/features/units/match"
import { formatDateTime, formatRupiah, toNum } from "@/lib/format"
import type {
  PoItemInput,
  PoStatusEvent,
  PurchaseOrderItemRow,
  PurchaseOrderRow,
} from "@/types/api"
import { PO_LABEL } from "./PurchaseOrderDetail/helpers"
import type { PoRow } from "./types"

// Product row with catalogue ids.
export type PoProductRow = ProductRow & { itemId?: number; vendorId?: number }

// Map snapshot product items.
// Profit after the product discount.
export function poItemsToProducts(
  items: PurchaseOrderItemRow[] | undefined,
  discountPct = 0,
  nominal = false,
): PoProductRow[] {
  if (!items) return []
  return items
    .filter((it) => it.itemType === "product")
    .map((it) => {
      const qty = toNum(it.qty)
      const sell = toNum(it.sellingPrice)
      const cost = toNum(it.costPrice)
      return {
        itemId: it.offeredItemId,
        vendorId: it.vendorId,
        vendor: it.vendorName,
        productUrl: it.productUrl,
        vendorStoreUrl: it.vendorStoreUrl,
        kode: it.itemCode ?? "",
        nama: it.itemName,
        requestedKode: it.requestedImpa ?? "",
        requestedNama: it.requestedName ?? "",
        qty,
        satuan: it.unitCode ?? "",
        hargaSatuan: sell,
        profitSatuan: lineUnitProfit(
          sell,
          cost,
          discountPct,
          nominal ? { subtotal: toNum(it.subtotal), qty } : undefined,
        ),
      }
    })
}

// Map snapshot shipping line.
export function poItemsToShipping(items: PurchaseOrderItemRow[] | undefined): ShippingRow {
  const ship = items?.find((it) => it.itemType === "shipping")
  if (!ship) return { nama: "Pengiriman", deadline: "", hargaSatuan: 0, alamat: "" }
  return {
    nama: ship.itemName,
    deadline: "",
    hargaSatuan: toNum(ship.sellingPrice),
    alamat: ship.shipDestination ?? "",
    hari: ship.shippingDays,
  }
}

// List row from the API.
export function poRowFromBackend(po: PurchaseOrderRow): PoRow {
  return {
    id: po.id,
    quotationId: po.quotationId,
    quotationNo: po.quotationNo,
    poNumber: po.poNumber,
    poDate: po.poDate.slice(0, 10),
    companyClientId: po.companyClientId,
    client: po.companyName,
    date: po.poDate,
    // PO's own total, which the invoice bills
    total: formatRupiah(po.poGrandTotal),
    status: po.status,
    rowVersion: po.rowVersion,
    deliveryNoteNumber: po.deliveryNoteNumber,
    fileName: po.fileName,
    objectKey: po.objectKey,
  }
}

type PoDetails = { poNumber: string; poDate: string }

// Filed invoice refuses any details write.
export function detailsChanged(row: Pick<PoRow, "poNumber" | "poDate">, next: PoDetails): boolean {
  return (
    next.poNumber.trim() !== (row.poNumber ?? "").trim() || next.poDate !== row.poDate.slice(0, 10)
  )
}

// Stored line, resent when untouched.
type PoLineSource = {
  quotationItemId?: number
  offeredItemId?: number
  itemName: string
  itemCode?: string
  qty: string
  unitId?: number
  // Absent unless the role sees selling
  sellingPrice?: string
  costPrice?: string
  isAvailable: boolean
  shipDestination?: string
  vendorProductId?: number
}

// Wizard row with stored line.
export type PoEditLine = ProductItem & {
  // Absent on a wizard-added line
  source?: PoLineSource
  // Set once the line is edited
  touched?: boolean
}

// Wizard rows from stored lines.
export function poLinesToEdit(
  items: PurchaseOrderItemRow[],
  unitCode: (unitId?: number) => string,
): PoEditLine[] {
  return items
    .filter((it) => it.itemType === "product")
    .map((it) => {
      const sell = toNum(it.sellingPrice)
      return {
        id: it.id,
        itemId: it.offeredItemId,
        vendorId: it.vendorId,
        vendorProductId: it.vendorProductId,
        nama: it.itemName,
        kodeImpa: it.itemCode ?? "",
        // Client request, raw from the quotation
        requestedNama: it.requestedName ?? "",
        requestedKodeImpa: it.requestedImpa ?? "",
        vendor: it.vendorName ?? "",
        jumlah: toNum(it.qty),
        satuan: it.unitCode ?? unitCode(it.unitId),
        // Unknown cost shows 0, never sent
        hargaBeli: toNum(it.costPrice),
        hargaJual: sell,
        source: {
          quotationItemId: it.quotationItemId,
          offeredItemId: it.offeredItemId,
          itemName: it.itemName,
          itemCode: it.itemCode,
          qty: it.qty,
          unitId: it.unitId,
          sellingPrice: it.sellingPrice,
          costPrice: it.costPrice,
          isAvailable: it.isAvailable,
          shipDestination: it.shipDestination,
          vendorProductId: it.vendorProductId,
        },
      }
    })
}

// Edited lines keep their source, marked touched.
export function upsertPoLine(
  lines: PoEditLine[],
  editing: PoEditLine | null,
  data: ProductAddFormData,
): PoEditLine[] {
  // The request never borrows the offer
  const fields = { ...productFields(data), requestedNama: data.requestedNama.trim() }
  if (editing) {
    return lines.map((p) => (p.id === editing.id ? { ...p, ...fields, touched: true } : p))
  }
  return [...lines, { id: nextLineId(lines), ...fields }]
}

// Unit id the save sends.
export function unitIdOf(line: PoEditLine, unitByText: UnitIndex): number | undefined {
  if (line.satuan.trim() === "") return line.source?.unitId
  return resolveUnit(unitByText, line.satuan)?.id
}

// Untouched lines go back exactly as stored.
export function lineToInput(line: PoEditLine, unitByText: UnitIndex): PoItemInput {
  const s = line.source
  // Line id keeps the stored harga jual
  const id = s ? line.id : undefined
  if (s && !line.touched) return { ...s, id }
  const costUnknown = s !== undefined && s.costPrice === undefined && line.hargaBeli === 0
  const sellingHidden = s !== undefined && s.sellingPrice === undefined
  return {
    id,
    // The request stays, whatever is offered
    quotationItemId: s?.quotationItemId,
    offeredItemId: line.itemId,
    itemName: line.nama || line.requestedNama,
    itemCode: line.kodeImpa || undefined,
    requestedName: line.requestedNama,
    requestedImpa: line.requestedKodeImpa || undefined,
    qty: String(line.jumlah),
    unitId: unitIdOf(line, unitByText),
    sellingPrice: sellingHidden ? undefined : String(line.hargaJual),
    costPrice: costUnknown ? undefined : String(line.hargaBeli),
    isAvailable: s?.isAvailable,
    shipDestination: s?.shipDestination,
    vendorProductId: line.vendorProductId,
    vendorId: line.vendorProductId === undefined ? line.vendorId : undefined,
    productUrl: line.productUrl,
  }
}

// Mirrors fn_update_po_items unit rule.
function unitRefused(line: PoEditLine, unitByText: UnitIndex): boolean {
  const s = line.source
  if (s && !line.touched) return false
  if (s && s.unitId === undefined && line.satuan.trim() === "") return false
  const id = unitIdOf(line, unitByText)
  if (id === undefined) return true
  if (id === s?.unitId) return false
  return resolveUnit(unitByText, line.satuan)?.isActive === false
}

// Mirrors fn_update_po_items line checks.
export function poLinesToFix(
  lines: PoEditLine[],
  unitByText: UnitIndex,
  pricing: boolean,
  // Past the gate, lines stay sourced
  sourced = false,
): LineProblem[] {
  return lines.flatMap((l, i) => {
    const name = (l.nama || l.requestedNama).trim()
    const problems: string[] = []
    if (name === "") problems.push("nama produk")
    if (qtyIssue(l.jumlah, true)) problems.push("jumlah")
    if (unitRefused(l, unitByText)) problems.push("satuan")
    if (pricing && !(l.hargaJual > 0)) problems.push("harga jual")
    if (sourced && l.vendorProductId === undefined && l.vendorId === undefined) {
      problems.push("vendor")
    }
    if (sourced && !(l.hargaBeli > 0)) problems.push("harga beli")
    if (problems.length === 0) return []
    return [{ id: l.id, position: i + 1, name: name || "Tanpa nama", problems }]
  })
}

// A PO save notice
export type PoSaveNotice = {
  text: string
  // Step that fixes it
  step?: number
}

const ADDRESS_NOTICE = "Alamat pengiriman wajib diisi karena ada produk tanpa alamat tujuan."

// Address past the gate, qty when reopened.
export function poSaveNotices(
  status: PurchaseOrderRow["status"],
  lines: PoEditLine[],
  shippingAddress: string,
  pricing: boolean,
): PoSaveNotice[] {
  const out: PoSaveNotice[] = []
  if (status === "DELIVERED" && lines.length > 0 && !lines.some((l) => l.jumlah > 0)) {
    out.push({ text: "Jumlah semua produk masih 0. Isi jumlah minimal satu produk.", step: 1 })
  }
  if (poNeedsAddress(status, lines) && shippingAddress.trim() === "") {
    out.push(
      pricing
        ? { text: ADDRESS_NOTICE, step: 2 }
        : { text: `${ADDRESS_NOTICE} Minta Kepala Operasional atau Super Admin mengisinya.` },
    )
  }
  return out
}

// Lines without their own destination.
export function linesNeedAddress(lines: PoEditLine[]): boolean {
  return lines.some((l) => !l.source?.shipDestination?.trim())
}

// Work started, so the gate holds.
export function poPastGate(status: PurchaseOrderRow["status"]): boolean {
  return status === "ON_PROGRESS" || status === "DELIVERED"
}

// Address required past the gate.
export function poNeedsAddress(status: PurchaseOrderRow["status"], lines: PoEditLine[]): boolean {
  return poPastGate(status) && linesNeedAddress(lines)
}

// Creation row's fixed note.
const CREATED_NOTE = "PO dibuat"

// Actor name when readable, else id.
export function poHistoryEntry(
  ev: PoStatusEvent,
  actorName?: string,
): { date: string; action: string } {
  const to = PO_LABEL[ev.toStatus]
  const note = ev.note?.trim()
  let action: string
  // Same status means client or contact change.
  if (ev.fromStatus === ev.toStatus) {
    action = note || to
  } else if (ev.fromStatus) {
    const move = `${PO_LABEL[ev.fromStatus]} → ${to}`
    action = note ? `${move}: ${note}` : move
  } else {
    action = note && note !== CREATED_NOTE ? `${to}: ${note}` : `Dibuat sebagai ${to}`
  }
  const who = actorName ?? `Pengguna #${ev.changedBy}`
  return { date: `${formatDateTime(ev.changedAt)} · ${who}`, action }
}

// Why the edit form waits.
export function loadFailureMessage(unitsFailed: boolean, itemsFailed: boolean): string {
  const what =
    unitsFailed && itemsFailed
      ? "Item PO dan daftar satuan gagal dimuat."
      : unitsFailed
        ? "Daftar satuan gagal dimuat, sehingga satuan tiap item belum dapat dicocokkan."
        : "Item PO gagal dimuat."
  return `${what} Coba lagi dalam beberapa saat.`
}

// Client PO number, else its quotation.
export function poCrumbLabel(poNumber: string | undefined, quotationNo: string): string {
  const no = poNumber?.trim()
  return no ? `PO ${no}` : `PO dari ${quotationNo}`
}
