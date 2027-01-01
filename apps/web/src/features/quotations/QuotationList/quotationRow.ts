import type { Status } from "@/features/quotations/types"
import { quotationBadge } from "../status"

// Badge colours, dashboard reuses.
export const quotationStatusBadge: Record<Status, { bg: string; color: string }> = quotationBadge

// Sortable table header columns.
export type SortableRowKey = "displayNo" | "date" | "total"

export type QuotationRow = {
  id: string
  displayNo: string
  client: string
  clientId: number
  date: string
  // Absent when role may not see it.
  totalCost?: string
  total?: string
  status: Status
}
