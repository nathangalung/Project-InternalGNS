import { QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { click, mount, settle, unmount } from "@/test/dom"
import { testQueryClient } from "@/test/query"
import type { DashboardSummary } from "@/types/api"
import * as api from "./api"
import Performance from "./Performance"

const router = vi.hoisted(() => ({ search: {}, navigate: vi.fn() }))
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => router.navigate,
  useSearch: () => router.search,
}))
vi.mock("./api")
const m = vi.mocked(api)

const figures = (revenue: string, quotations: number): DashboardSummary => ({
  totalRevenue: revenue,
  totalExpenses: "0",
  totalProfit: revenue,
  totalPpn: "0",
  totalQuotations: quotations,
  totalQuotationsRejected: 0,
  totalPo: 0,
  totalInvoices: 0,
  totalInvoicesPaid: 0,
  invoicesDueSoon: 0,
  invoicesOverdue: 0,
  quotationStatuses: [],
  poStatuses: [],
  invoiceStatuses: [],
})

async function open(search: object, day: string) {
  vi.useFakeTimers({ now: new Date(`${day}T05:00:00Z`), toFake: ["Date"] })
  router.search = search
  await mount(
    <QueryClientProvider client={testQueryClient()}>
      <Performance financial sales />
    </QueryClientProvider>,
  )
  await settle()
}
const card = (label: string) => {
  const found = [...document.querySelectorAll("button")].find(
    (b) => b.firstElementChild?.textContent === label,
  )
  if (!found) throw new Error(`no card ${label}`)
  return found
}
const shown = (label: string) => [...card(label).children].slice(1).map((e) => e.textContent)

beforeEach(() => {
  vi.clearAllMocks()
  m.timeseries.mockResolvedValue([])
})
afterEach(async () => {
  await unmount()
  vi.useRealTimers()
})

it("compares money only once the year is over", async () => {
  m.summary.mockImplementation(async (from) =>
    from === "2026-01-01" ? figures("112000000", 30) : figures("100000000", 20),
  )
  await open({ year: 2026 }, "2027-01-02")
  expect(shown("Pendapatan")).toEqual(["Rp112.000.000", "Naik 12% dari Rp100Jt"])
  expect(shown("Quotation Dibuat")).toEqual(["30", "Naik 50% dari 20"])
  expect(document.body.textContent).toContain("Pembanding adalah 1 Jan 2025 sampai 31 Des 2025.")
  expect(document.body.textContent).not.toContain("setelah periodenya selesai")
})

it("opens an empty new year beside the same days before", async () => {
  m.summary.mockImplementation(async (from) =>
    from === "2027-01-01" ? figures("0", 0) : figures("5000000", 4),
  )
  await open({}, "2027-01-02")
  expect(m.summary.mock.calls).toContainEqual(["2026-01-01", "2026-01-03"])
  expect(shown("Pendapatan")).toEqual(["Rp0"])
  expect(shown("Quotation Dibuat")).toEqual(["0", "Turun 100% dari 4"])
  expect(shown("Quotation Disetujui")).toEqual(["-"])
  expect(document.body.textContent).toContain("setelah periodenya selesai")
  // January alone is drawn.
  expect(document.querySelectorAll("tbody tr")).toHaveLength(1)
})

it.each([
  ["Pengeluaran", "/invoices", "paid"],
  ["Quotation Dibuat", "/quotations", undefined],
  ["Purchase Order", "/purchase-orders", "PENDING,UPLOADED,ON_PROGRESS,DELIVERED"],
])("opens the rows the %s card counts", async (label, to, status) => {
  m.summary.mockResolvedValue(figures("0", 0))
  await open({ year: 2026, month: 12 }, "2027-01-02")
  await click(card(label))
  const range = ["2026-12-01", "2026-12-31"]
  const { search, ...rest } = router.navigate.mock.calls[0][0]
  expect(rest).toEqual({ to })
  expect(search.status).toBe(status)
  expect([search.from ?? search.createdFrom, search.to ?? search.createdTo]).toEqual(range)
})
