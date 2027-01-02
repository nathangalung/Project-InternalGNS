import { describe, expect, it } from "vitest"
import { dueSoonSearch, unansweredSearch } from "./cardSearch"
import { openTasks } from "./tasks"

describe("openTasks", () => {
  it("keeps work in API order and skips empty or unknown keys", () => {
    const rows = openTasks(
      [
        { key: "receivables_late", count: 2, amount: "5000.00" },
        { key: "payables_late", count: 0, amount: "0" },
        { key: "toString", count: 1 },
        { key: "invoices_due_soon", count: 1 },
        // Belongs to the other page.
        { key: "purchases_late", count: 4 },
      ],
      "finance",
      "2026-12-28",
    )
    expect(rows.map((r) => [r.key, r.count, r.link.to])).toEqual([
      ["receivables_late", 2, "/receivables"],
      ["invoices_due_soon", 1, "/invoices"],
    ])
  })

  it("opens the list each task counts", () => {
    const today = "2026-12-28"
    const want: Record<string, object> = {
      quotations_unanswered: { to: "/quotations", search: unansweredSearch(today) },
      receivables_late: { to: "/receivables", search: { late: 1 } },
      payables_late: { to: "/payables", search: { late: 1 } },
      invoices_due_soon: { to: "/invoices", search: dueSoonSearch(today) },
      invoices_awaiting_replacement: { to: "/invoices", search: { awaiting: 1 } },
      purchases_late: { to: "/purchases/receipts", search: { status: "late" } },
      lines_to_order: { to: "/purchase-needs" },
      purchases_without_receipt: { to: "/purchases/receipts", search: { nofile: 1 } },
    }
    const all = Object.keys(want).map((key) => ({ key, count: 1 }))
    const rows = [...openTasks(all, "operations", today), ...openTasks(all, "finance", today)]
    expect(Object.fromEntries(rows.map((r) => [r.key, r.link]))).toEqual(want)
  })
})
