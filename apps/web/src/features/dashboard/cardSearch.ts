import { addDays } from "@/lib/date-range"
import type { Period } from "./period"

// Kustom range with an inclusive end.
function customRange(period: Period) {
  return { preset: "custom" as const, from: period.from, to: addDays(period.to, -1) }
}

// Quotation or PO list behind a card.
export function documentSearch(period: Period | null, status?: string) {
  return { ...(status ? { status } : {}), ...(period ? customRange(period) : {}) }
}

// Total PO leaves cancelled out.
export const ACTIVE_PO = "PENDING,UPLOADED,ON_PROGRESS,DELIVERED"

// Invoice list behind a card.
export function invoiceSearch(period: Period | null, status?: string) {
  const range = period ? customRange(period) : null
  return {
    ...(status ? { status } : {}),
    ...(range ? { created: range.preset, createdFrom: range.from, createdTo: range.to } : {}),
  }
}

// Same week the due soon count reads.
export function dueSoonSearch(today: string) {
  return {
    status: "draft,sent",
    due: "custom" as const,
    dueFrom: today,
    dueTo: addDays(today, 7),
  }
}
