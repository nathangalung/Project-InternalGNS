import { describe, expect, it } from "vitest"
import { validateInvoiceSearch } from "@/features/invoices/list-search"
import { validatePoSearch } from "@/features/purchaseOrders/list-search"
import { validateQuotationSearch } from "@/features/quotations/list-search"
import { quotationBadge } from "@/lib/status"
import type { DashboardStatusCount, InvoiceBackendRow, QuotationListRow, Role } from "@/types/api"
import {
  ACTIVE_PO,
  type CardKey,
  cardRoute,
  documentSearch,
  dueSoonSearch,
  invoiceSearch,
  NEUTRAL_BADGE,
  statusCount,
  toRecentInvoices,
  toRecentQuotation,
} from "./helpers"

// Card gating per role
describe("cardRoute", () => {
  const cases: { role: Role | undefined; key: CardKey; want: string | null }[] = [
    { role: "superadmin", key: "invoices", want: "/invoices" },
    { role: "superadmin", key: "quotations", want: "/quotations" },
    { role: "superadmin", key: "purchaseOrders", want: "/purchase-orders" },
    { role: "finance", key: "invoices", want: "/invoices" },
    { role: "finance", key: "quotations", want: "/quotations" },
    { role: "finance", key: "purchaseOrders", want: "/purchase-orders" },
    { role: "finance_input", key: "quotations", want: null },
    { role: "finance_input", key: "purchaseOrders", want: "/purchase-orders" },
    { role: "operational_input", key: "invoices", want: null },
    { role: "operational", key: "invoices", want: null },
    { role: "operational", key: "quotations", want: "/quotations" },
    { role: "operational", key: "purchaseOrders", want: "/purchase-orders" },
    { role: undefined, key: "quotations", want: null },
  ]
  for (const c of cases) {
    it(`${c.role ?? "no role"} ${c.key}`, () => {
      expect(cardRoute(c.key, c.role)).toBe(c.want)
    })
  }
})

// Status list lookup
describe("statusCount", () => {
  const list: DashboardStatusCount[] = [
    { status: "rejected", label: "Ditolak", count: 3 },
    { status: "cancelled", label: "Dibatalkan", count: 0 },
  ]
  const cases = [
    { name: "present", list, status: "rejected", want: 3 },
    { name: "zero stays zero", list, status: "cancelled", want: 0 },
    { name: "absent", list, status: "accepted", want: undefined },
    { name: "no list", list: undefined, status: "rejected", want: undefined },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(statusCount(c.list, c.status)).toBe(c.want)
    })
  }
})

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
