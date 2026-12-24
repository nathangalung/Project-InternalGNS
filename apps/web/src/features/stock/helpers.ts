import { formatNumber } from "@/lib/format"
import type { ListSort } from "@/lib/list-search"
import type { StockAdjustInput, StockBalance, StockOpeningInput } from "@/types/api"
import type { StockParams } from "./api"
import type { StockFilterValues, StockSort } from "./list-search"

// List query from screen state.
export function stockParams(
  search: string,
  f: StockFilterValues,
  sort: ListSort<StockSort> | null,
  page?: { limit: number; offset: number },
): StockParams {
  return {
    q: search || undefined,
    empty: f.showEmpty ? 1 : undefined,
    sortBy: sort?.key,
    sortDir: sort?.dir,
    ...page,
  }
}

const MONEY = /^\d+(\.\d{1,2})?$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

export type OpeningForm = {
  itemId: number | null
  itemName: string
  unitId: number | null
  qty: string
  unitCost: string
  movementDate: string
}

export function emptyOpeningForm(today: string): OpeningForm {
  return {
    itemId: null,
    itemName: "",
    unitId: null,
    qty: "",
    unitCost: "",
    movementDate: today,
  }
}

type OpeningField = "item" | "unit" | "qty" | "unitCost" | "movementDate"

export function openingErrors(f: OpeningForm): Partial<Record<OpeningField, string>> {
  const out: Partial<Record<OpeningField, string>> = {}
  if (f.itemId === null) out.item = "Pilih produk."
  if (f.unitId === null) out.unit = "Pilih satuan."
  if (!(Number(f.qty) > 0)) out.qty = "Jumlah harus lebih dari 0."
  if (!MONEY.test(f.unitCost)) out.unitCost = "Harga per satuan harus berupa angka 0 atau lebih."
  if (f.movementDate && !DAY.test(f.movementDate)) out.movementDate = "Tanggal tidak valid."
  return out
}

export function openingInput(f: OpeningForm): StockOpeningInput {
  return {
    itemId: f.itemId as number,
    unitId: f.unitId as number,
    qty: f.qty,
    unitCost: f.unitCost,
    ...(f.movementDate ? { movementDate: f.movementDate } : {}),
  }
}

export type AdjustForm = { countedQty: string; reason: string; unitCost: string }

// Empty stock has no average.
export function needsUnitCost(expectedQty: string, countedQty: string): boolean {
  return Number(expectedQty) === 0 && Number(countedQty) > 0
}

type AdjustField = "countedQty" | "reason" | "unitCost"

export function adjustErrors(b: StockBalance, f: AdjustForm): Partial<Record<AdjustField, string>> {
  const out: Partial<Record<AdjustField, string>> = {}
  const counted = Number(f.countedQty)
  if (f.countedQty.trim() === "" || !(counted >= 0)) {
    out.countedQty = "Jumlah fisik harus berupa angka 0 atau lebih."
  } else if (counted === Number(b.qty)) {
    out.countedQty = "Jumlah fisik sama dengan stok tercatat."
  }
  if (f.reason.trim() === "") out.reason = "Alasan wajib diisi."
  if (needsUnitCost(b.qty, f.countedQty) && !MONEY.test(f.unitCost)) {
    out.unitCost = "Harga per satuan wajib diisi untuk stok kosong."
  }
  return out
}

export function adjustInput(b: StockBalance, f: AdjustForm): StockAdjustInput {
  return {
    itemId: b.itemId,
    unitId: b.unitId,
    expectedQty: b.qty,
    countedQty: f.countedQty,
    reason: f.reason.trim(),
    ...(needsUnitCost(b.qty, f.countedQty) ? { unitCost: f.unitCost } : {}),
  }
}

// Smaller of need and stock.
export function takeDefault(openQty: string, stockQty: string): string {
  return String(Math.min(Number(openQty), Number(stockQty)))
}

export function takeError(qty: string, openQty: string, stockQty: string): string | null {
  const n = Number(qty)
  if (!(n > 0)) return "Jumlah harus lebih dari 0."
  const max = Number(takeDefault(openQty, stockQty))
  if (n > max) return `Paling banyak ${formatNumber(max)} sesuai stok dan kebutuhan PO.`
  return null
}

// Ledger qty with its sign.
export function signedQty(qty: string): string {
  const n = Number(qty)
  return `${n > 0 ? "+" : ""}${formatNumber(n)}`
}
