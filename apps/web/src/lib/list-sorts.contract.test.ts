import { expect, it } from "vitest"
import { cashListSchema } from "@/features/cashEntries/list-search"
import { clientListSchema } from "@/features/clients/list-search"
import { invoiceListSchema } from "@/features/invoices/list-search"
import { productListSchema } from "@/features/items/list-search"
import { billListSchema } from "@/features/ledger/list-search"
import { profitListSchema } from "@/features/profit/list-search"
import { poListSchema } from "@/features/purchaseOrders/list-search"
import { poProgressListSchema, purchaseListSchema } from "@/features/purchases/list-search"
import { quotationListSchema } from "@/features/quotations/list-search"
import { QUOTATION_SORT_API } from "@/features/quotations/QuotationList/quotationRow"
import { stockListSchema } from "@/features/stock/list-search"
import { userListSchema } from "@/features/users/list-search"
import { vendorItemsSchema, vendorListSchema } from "@/features/vendors/list-search"

// The API's sort keys, by glob.
const tables = import.meta.glob<Record<string, string[]>>(
  "../../../api/internal/app/testdata/list_sorts.json",
  { eager: true, import: "default" },
)
const table = Object.values(tables)[0]

const offered: Record<string, readonly string[] | undefined> = {
  quotations: quotationListSchema.sortKeys?.map((k) => QUOTATION_SORT_API[k]),
  "purchase-orders": poListSchema.sortKeys,
  invoices: invoiceListSchema.sortKeys,
  clients: clientListSchema.sortKeys,
  vendors: vendorListSchema.sortKeys,
  "vendors/items": vendorItemsSchema.sortKeys,
  items: productListSchema.sortKeys,
  "items/search": productListSchema.sortKeys,
  users: userListSchema.sortKeys,
  "cash-entries": cashListSchema.sortKeys,
  purchases: purchaseListSchema.sortKeys,
  "purchases/by-po": poProgressListSchema.sortKeys,
  stock: stockListSchema.sortKeys,
  profit: profitListSchema.sortKeys,
  receivables: billListSchema.sortKeys,
  payables: billListSchema.sortKeys,
}

// An unknown key silently keeps the default.
it("offers exactly the columns the API sorts", () => {
  const sorted = (t: Record<string, readonly string[] | undefined>) =>
    Object.fromEntries(Object.entries(t).map(([k, v]) => [k, [...(v ?? [])].sort()]))
  expect(sorted(offered)).toEqual(sorted(table))
})
