import type { ProductRow } from "@/features/quotations/types"

// Unit profit after the product discount.
export function netUnitProfit(sell: number, cost: number, pct: number): number {
  return sell * (1 - pct / 100) - cost
}

// Nominal mode reads the stored net line.
export function lineUnitProfit(
  sell: number,
  cost: number,
  pct: number,
  nominalNet?: { subtotal: number; qty: number },
): number {
  if (!nominalNet || !(nominalNet.qty > 0)) return netUnitProfit(sell, cost, pct)
  return nominalNet.subtotal / nominalNet.qty - cost
}

// Lines already carry the discount.
export function totalLineProfit(products: ProductRow[]): number {
  const sum = products.reduce((s, p) => s + p.qty * p.unitProfit, 0)
  return Math.round(sum * 100) / 100
}
