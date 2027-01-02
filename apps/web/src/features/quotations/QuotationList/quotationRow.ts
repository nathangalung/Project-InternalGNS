import type { Status } from "@/features/quotations/types"
import type { QuotationSortKey } from "@/types/api"
import { quotationBadge } from "../status"

// Badge colours, dashboard reuses.
export const quotationStatusBadge: Record<Status, { bg: string; color: string }> = quotationBadge

// Sortable table header columns.
export type SortableRowKey = "displayNo" | "client" | "date" | "totalCost" | "total" | "status"

// Column to API sort key.
export const QUOTATION_SORT_API: Record<SortableRowKey, QuotationSortKey> = {
  displayNo: "quotationNo",
  client: "client",
  date: "createdAt",
  totalCost: "totalCost",
  total: "grandTotal",
  status: "status",
}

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
