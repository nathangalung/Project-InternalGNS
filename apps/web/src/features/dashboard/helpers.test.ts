import { describe, expect, it } from "vitest"
import { validateInvoiceSearch } from "@/features/invoices/list-search"
import { validatePoSearch } from "@/features/purchaseOrders/list-search"
import { validateQuotationSearch } from "@/features/quotations/list-search"
import { quotationBadge } from "@/lib/status"
import type { DashboardStatusCount, InvoiceBackendRow, QuotationListRow } from "@/types/api"
import {
  ACTIVE_PO,
  changeText,
  documentSearch,
  dueSoonSearch,
  invoiceSearch,
  NEUTRAL_BADGE,
  openTasks,
  previousSpan,
  toRecentInvoices,
  toRecentQuotation,
} from "./helpers"

// Raw API rows, unknown statuses included.
function quotation(status: string): QuotationListRow {
  return JSON.parse(
    JSON.stringify({
      id: 7,
      quotationNo: "Q-0007",
      version: 2,
      companyClientId: 4,
      companyName: "PT Laut",
      status,
      grandTotal: "1500000",
      subtotal: "1500000",
      totalDiscount: "0",
      totalHargaBeli: "900000",
      productCount: 3,
      createdAt: "2026-09-01T03:00:00Z",
    }),
  )
}

// Recent quotation mapping
describe("toRecentQuotation", () => {
  const labels: DashboardStatusCount[] = [
    { status: "rejected", label: "Ditolak", count: 1 },
    { status: "revision", label: "Direvisi", count: 1 },
    { status: "cancelled", label: "Dibatalkan", count: 1 },
    { status: "archived", label: "Diarsipkan", count: 1 },
  ]

  it("maps the display fields", () => {
    const row = toRecentQuotation(quotation("sent"))
    expect(row).toMatchObject({
      id: 7,
      quotationNo: "Q-0007",
      version: 2,
      client: "PT Laut",
      clientId: 4,
      productCount: 3,
      total: "Rp1.500.000",
      label: "Dikirim",
      badge: quotationBadge.Dikirim,
    })
  })

  const cases = [
    { name: "known status keeps its label", status: "rejected", want: "Ditolak" },
    { name: "API label wins over the local one", status: "revision", want: "Direvisi" },
    { name: "cancelled reads Dibatalkan", status: "cancelled", want: "Dibatalkan" },
    { name: "unknown status uses the API label", status: "archived", want: "Diarsipkan" },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(toRecentQuotation(quotation(c.status), labels).label).toBe(c.want)
    })
  }

  it("known status badge is its own", () => {
    expect(toRecentQuotation(quotation("rejected"), labels).badge).toEqual(quotationBadge.Ditolak)
  })

  it("unknown status gets a neutral badge, not a crash", () => {
    expect(toRecentQuotation(quotation("archived"), labels).badge).toEqual(NEUTRAL_BADGE)
  })

  it("unknown status without labels shows the raw value", () => {
    expect(toRecentQuotation(quotation("archived")).label).toBe("archived")
  })
})

function invoice(id: number, over: Partial<InvoiceBackendRow> = {}): InvoiceBackendRow {
  const status = over.status ?? "sent"
  return {
    id,
    invoiceNo: `INV-${id}`,
    quotationId: 100 + id,
    quotationNo: `Q-${id}`,
    companyClientId: 9,
    companyName: "PT Laut",
    invoiceDate: "2026-09-01",
    dueDate: "2099-01-01",
    total: "2000000",
    rounding: "0.00",
    ppnEnabled: true,
    shippingPpn: true,
    status,
    effectiveStatus: status,
    rowVersion: 1,
    createdAt: "2026-09-01T03:00:00Z",
    updatedAt: "2026-09-01T03:00:00Z",
    ...over,
  }
}

// Recent invoice mapping
describe("toRecentInvoices", () => {
  it("keys links by quotation and client id", () => {
    const [row] = toRecentInvoices([invoice(1)])
    expect(row).toMatchObject({
      id: 1,
      quotationId: 101,
      clientId: 9,
      invoiceNo: "INV-1",
      total: "Rp2.000.000",
      status: "DIKIRIM",
    })
  })

  it("drops cancelled and caps at five", () => {
    const rows = [
      invoice(1, { status: "cancelled" }),
      ...[2, 3, 4, 5, 6, 7].map((id) => invoice(id)),
    ]
    expect(toRecentInvoices(rows).map((r) => r.id)).toEqual([2, 3, 4, 5, 6])
  })

  const cases = [
    { name: "paid", over: { status: "paid" as const }, want: "DIBAYAR" },
    {
      name: "server-derived overdue",
      over: { effectiveStatus: "overdue" as const },
      want: "TERLAMBAT",
    },
    { name: "draft", over: { status: "draft" as const }, want: "DRAF" },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const [row] = toRecentInvoices([invoice(1, c.over)])
      expect(row?.status).toBe(c.want)
    })
  }

  it("uses the invoice date when there is no due date", () => {
    const [row] = toRecentInvoices([invoice(1, { dueDate: undefined, invoiceDate: "2099-02-02" })])
    expect(row?.dueDate).toBe("2099-02-02")
  })

  it("totals from the subtotal when total is missing", () => {
    const [row] = toRecentInvoices([invoice(1, { total: undefined, subtotal: "5000" })])
    expect(row?.total).toBe("Rp5.000")
  })
})

// The lists must keep every key.
describe("card and alert links", () => {
  const year = { from: "2026-01-01", to: "2027-01-01" }

  it.each([
    [undefined, null, {}],
    ["paid", null, { status: "paid" }],
    [
      "paid",
      year,
      {
        status: "paid",
        created: "kustom",
        createdFrom: "2026-01-01",
        createdTo: "2026-12-31",
      },
    ],
  ])("invoice status %s", (status, period, want) => {
    const search = invoiceSearch(period, status)
    expect(search).toEqual(want)
    expect(validateInvoiceSearch(search)).toEqual(want)
  })

  it("quotation and PO cards carry status and period", () => {
    const range = { preset: "kustom", from: "2026-01-01", to: "2026-12-31" }
    expect(documentSearch(null)).toEqual({})
    const rejected = documentSearch(year, "rejected")
    expect(validateQuotationSearch(rejected)).toEqual({ status: "rejected", ...range })
    expect(validatePoSearch(documentSearch(year, ACTIVE_PO))).toEqual({
      status: ACTIVE_PO,
      ...range,
    })
  })

  it("due soon opens today and the next seven days", () => {
    const want = {
      status: "draft,sent",
      due: "kustom",
      dueFrom: "2026-12-28",
      dueTo: "2027-01-04",
    }
    expect(dueSoonSearch("2026-12-28")).toEqual(want)
    expect(validateInvoiceSearch(want)).toEqual(want)
  })
})

describe("previousSpan", () => {
  it.each([
    ["a past year, whole", { year: 2025, month: null }, "2026-12-30", "2024-01-01", "2025-01-01"],
    ["this year, same days", { year: 2026, month: null }, "2026-03-10", "2025-01-01", "2025-03-11"],
    ["January, last December", { year: 2026, month: 0 }, "2026-12-30", "2025-12-01", "2026-01-01"],
    ["this month, same days", { year: 2026, month: 11 }, "2026-12-01", "2026-11-01", "2026-11-02"],
    ["a longer month, capped", { year: 2026, month: 2 }, "2026-03-31", "2026-02-01", "2026-03-01"],
  ])("%s", (_name, filters, today, from, to) => {
    expect(previousSpan(filters, today)).toEqual({ from, to })
  })

  it("has none for a month not begun", () => {
    expect(previousSpan({ year: 2026, month: 5 }, "2026-05-31")).toBeNull()
  })
})

describe("changeText", () => {
  it.each([
    [112, 100, "Naik 12%"],
    [50, 100, "Turun 50%"],
    [100, 100, "Tetap"],
    [0, 0, "Tetap"],
    [5, 0, "Naik dari 0"],
    [-5, 0, "Turun dari 0"],
    [1001, 1000, "Naik kurang dari 1%"],
    // A smaller loss is a rise.
    [-50, -100, "Naik 50%"],
    [20000, 100, "Naik 19.900%"],
  ])("%d after %d", (now, before, want) => {
    expect(changeText(now, before)).toBe(want)
  })
})

describe("openTasks", () => {
  it("keeps work in API order and skips empty or unknown keys", () => {
    const rows = openTasks(
      [
        { key: "receivables_late", count: 2, amount: "5000.00" },
        { key: "payables_late", count: 0, amount: "0" },
        { key: "toString", count: 1 },
        { key: "invoices_due_soon", count: 1 },
      ],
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
      receivables_late: { to: "/receivables", search: { late: 1 } },
      payables_late: { to: "/payables", search: { late: 1 } },
      invoices_due_soon: { to: "/invoices", search: dueSoonSearch(today) },
      invoices_awaiting: { to: "/invoices", search: { awaiting: 1 } },
      notas_late: { to: "/purchases/notas", search: { status: "late" } },
      lines_to_order: { to: "/purchase-needs" },
      notas_without_file: { to: "/purchases/notas", search: { nofile: 1 } },
    }
    const rows = openTasks(
      Object.keys(want).map((key) => ({ key, count: 1 })),
      today,
    )
    expect(Object.fromEntries(rows.map((r) => [r.key, r.link]))).toEqual(want)
  })
})
