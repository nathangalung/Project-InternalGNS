// Product kinds, items_kind_check mirrors.
export const ITEM_KINDS = [
  { value: "goods", label: "Barang" },
  { value: "service", label: "Jasa" },
  { value: "delivery", label: "Pengiriman" },
] as const
export type ItemKind = (typeof ITEM_KINDS)[number]["value"]

// Only Pengiriman may cost nothing.
export function costMissing(cost: number | null, kind?: string): boolean {
  if (cost === null) return true
  return !(cost > 0 || (cost === 0 && kind === "delivery"))
}

// Blank, or a refused 0, is null.
export function storedCost(cost: string | null | undefined, kind?: string): number | null {
  const n = cost === null || cost === undefined || cost === "" ? null : Number(cost)
  return costMissing(n, kind) ? null : n
}

export const COST_REQUIRED_ERROR = "Harga beli harus lebih dari 0. Hanya Pengiriman yang boleh 0."

export const ITEM_KIND_HINT =
  "Jasa dan Pengiriman masuk Coretax sebagai jasa. Pengiriman tidak ikut invoice PO yang juga berisi barang atau jasa, tagih lewat quotation tersendiri."
