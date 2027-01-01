import {
  applyDiscountSteps,
  formatPercent,
  formatRupiah,
  type StepValue,
  sumRupiah,
} from "@/lib/format"
import type { DiscountStep } from "@/types/api"

// API caps the list here.
export const MAX_DISCOUNT_STEPS = 10

// Same words as API refusals.
export const STEP_PCT_INVALID =
  "Diskon persen harus lebih dari 0 sampai 100 dengan paling banyak 2 desimal."
export const STEP_NOMINAL_INVALID =
  "Diskon nominal harus lebih dari 0 dengan paling banyak 2 desimal."
export const STEPS_OVER =
  "Total diskon melebihi total harga produk. Kurangi diskon atau ubah baris produk."

// A summary row.
export type DiscountLine = { label: string; amount: number }

// Shipping is never discounted.
export function stepLabel(step: Pick<StepValue, "kind" | "value">): string {
  return discountLabel(step.kind === "pct" ? step.value : undefined)
}

// Mirrors validate.Discount per step.
export function stepValueError(kind: StepValue["kind"], text: string): string | null {
  const t = text.trim()
  const n = Number(t)
  const ok = /^\d{1,13}(\.\d{1,2})?$/.test(t) && n > 0
  if (kind === "pct") return ok && n <= 100 ? null : STEP_PCT_INVALID
  return ok ? null : STEP_NOMINAL_INVALID
}

// A lone pct step: percent mode.
export function normalizeSteps(steps: StepValue[]): {
  discountPct: number
  discountSteps: StepValue[] | null
} {
  if (steps.length === 0) return { discountPct: 0, discountSteps: null }
  if (steps.length === 1 && steps[0].kind === "pct") {
    return { discountPct: steps[0].value, discountSteps: null }
  }
  return { discountPct: 0, discountSteps: steps }
}

// Absent in percent mode.
export function toApiSteps(steps: StepValue[] | null): DiscountStep[] | undefined {
  return steps?.map((s) => ({ kind: s.kind, value: String(s.value) }))
}

// API steps back to numbers.
export function fromApiSteps(steps: DiscountStep[] | undefined): StepValue[] | null {
  return steps ? steps.map((s) => ({ kind: s.kind, value: Number(s.value) })) : null
}

// Each step amount on gross.
export function previewLines(steps: StepValue[], gross: number): DiscountLine[] {
  const amounts = applyDiscountSteps(steps, gross)
  return steps.map((s, i) => ({ label: stepLabel(s), amount: amounts[i] }))
}

// Rows the server filed.
export function filedLines(
  pct: number | undefined,
  total: number,
  steps: DiscountStep[] | undefined,
): DiscountLine[] {
  if (steps) {
    return steps.map((s) => ({
      label: stepLabel({ ...s, value: Number(s.value) }),
      amount: Number(s.amount),
    }))
  }
  if (!(total > 0)) return []
  return [{ label: discountLabel(pct), amount: total }]
}

// Sum of the shown rows.
export function linesTotal(lines: DiscountLine[]): number {
  return sumRupiah(lines.map((l) => l.amount))
}

// Button text beside product table.
export function discountButtonLabel(pct: number, steps: StepValue[] | null): string {
  if (steps && steps.length === 1) return `Diskon (${formatRupiah(steps[0].value)})`
  if (steps && steps.length > 1) return `Diskon (${steps.length} Tahap)`
  if (pct > 0) return `Diskon (${formatPercent(pct)})`
  return "Tambah Diskon"
}

// Shipping is never discounted.
export function discountLabel(pct?: number): string {
  return pct ? `Diskon Produk ${formatPercent(pct)}` : "Diskon Produk"
}
