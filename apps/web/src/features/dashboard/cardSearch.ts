import { addDays } from "@/lib/date-range"
import type { Period } from "./period"

const lastDay = (period: Period) => addDays(period.to, -1)

// Quotation or PO list behind a card.
export function documentSearch(period: Period, status?: string) {
  return { ...(status ? { status } : {}), from: period.from, to: lastDay(period) }
}

// Total PO leaves cancelled out.
export const ACTIVE_PO = "PENDING,UPLOADED,ON_PROGRESS,DELIVERED"

// Invoice list behind a card.
export function invoiceSearch(period: Period, status?: string) {
  return { ...(status ? { status } : {}), createdFrom: period.from, createdTo: lastDay(period) }
}

// Same week the due soon count reads.
export function dueSoonSearch(today: string) {
  return { status: "draft,sent", dueFrom: today, dueTo: addDays(today, 7) }
}

// Same days the unanswered count reads.
export function unansweredSearch(today: string) {
  return { status: "sent", from: addDays(today, -90), to: addDays(today, -7) }
}
