import type { ProductRow, ShippingRow } from "@/features/quotations/types"
import { toNum } from "@/lib/format"
import type { InvoiceItemRow } from "@/types/api"

// Map snapshot product items.
export function invoiceItemsToProducts(items: InvoiceItemRow[] | undefined): ProductRow[] {
  if (!items) return []
  return items
    .filter((it) => it.lineType === "product")
    .map((it) => {
      const qty = toNum(it.qty)
      // Show gross, discount row carries it.
      const net = toNum(it.unitPrice)
      const gross = toNum(it.grossUnitPrice) || net
      const cost = toNum(it.costPrice)
      return {
        // Catalog link, free text has none
        itemId: it.offeredItemId,
        lineId: it.id,
        impaCode: it.itemCode ?? "",
        name: it.itemName,
        qty,
        unit: it.unitCode ?? "",
        unitPrice: gross,
        // From the billed line net.
        unitProfit: (it.dpp && qty > 0 ? toNum(it.dpp) / qty : net) - cost,
      }
    })
}

// Map first shipping snapshot row.
export function invoiceItemsToShipping(items: InvoiceItemRow[] | undefined): ShippingRow {
  const ship = items?.find((it) => it.lineType === "shipping")
  if (!ship) return { name: "", deadline: "", unitPrice: 0 }
  return {
    name: ship.itemName,
    deadline: "",
    unitPrice: toNum(ship.unitPrice) * toNum(ship.qty),
    address: ship.shipDestination ?? undefined,
  }
}
