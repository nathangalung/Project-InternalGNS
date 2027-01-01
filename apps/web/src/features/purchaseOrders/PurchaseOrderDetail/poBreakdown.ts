import { type DiscountLine, filedLines } from "@/features/quotations/discount"
import { toNum } from "@/lib/format"
import type { PurchaseOrderRow } from "@/types/api"

// Figures the cost breakdown renders.
export type PoBreakdown = {
  total: number
  // A row per filed discount
  discounts: DiscountLine[]
  subTotal: number
  otherTaxBase: number
  ppn12: number
  totalProfit: number
  grandTotal: number
}

// Totals from v_po_totals, matching the invoice.
export function poBreakdown(po: PurchaseOrderRow): PoBreakdown {
  const subTotal = toNum(po.poSubtotal)
  const totalDiscount = toNum(po.poTotalDiscount)
  return {
    total: subTotal + totalDiscount,
    discounts: filedLines(toNum(po.discountPct), totalDiscount, po.discountSteps),
    subTotal,
    otherTaxBase: toNum(po.poOtherTaxBase),
    ppn12: toNum(po.poPpnAmount),
    totalProfit: toNum(po.poTotalProfit),
    grandTotal: toNum(po.poGrandTotal),
  }
}
