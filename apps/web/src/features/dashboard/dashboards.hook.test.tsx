import { QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { queryKeys } from "@/lib/query-keys"
import { button, click, mount, settle, type, unmount } from "@/test/dom"
import { testQueryClient } from "@/test/query"
import type { DashboardRankingRow, DashboardSummary, Role } from "@/types/api"
import * as api from "./api"
import FinanceOverview from "./FinanceOverview"
import OperationsOverview from "./OperationsOverview"
import TopRankings from "./TopRankings"

const router = vi.hoisted(() => ({ search: {}, navigate: vi.fn() }))
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  linkOptions: (o: object) => o,
  useNavigate: () => router.navigate,
  useSearch: () => router.search,
}))
vi.mock("@/hooks/useNavTrail", () => ({ useTrailState: () => undefined }))
vi.mock("./api")
const m = vi.mocked(api)

const FEBRUARY = { from: "2026-02-01", to: "2026-02-28" }

const figures = (over: Partial<DashboardSummary> = {}): DashboardSummary => ({
  totalRevenue: "0",
  totalExpenses: "0",
  totalProfit: "0",
  totalPpn: "0",
  totalSales: "0",
  totalSalesProfit: "0",
  totalQuotations: 0,
  totalQuotationsRejected: 0,
  totalPo: 0,
  totalInvoices: 0,
  totalInvoicesPaid: 0,
  invoicesDueSoon: 0,
  invoicesOverdue: 0,
  quotationStatuses: [],
  poStatuses: [],
  invoiceStatuses: [],
  ...over,
})
const invoices = (status: string, count: number) => ({ status, label: status, count })
const ranked = (id: number, over: Partial<DashboardRankingRow> = {}): DashboardRankingRow => ({
  id,
  name: `Nama ${id}`,
  value: String(1000 - id),
  sharePct: 10,
  poCount: 2,
  quotationCount: 3,
  ...over,
})

async function open(page: ReactNode, role: Role, search: object = FEBRUARY) {
  router.search = search
  const client = testQueryClient()
  client.setQueryData(queryKeys.auth.me(), { id: 1, role })
  client.setQueryDefaults(queryKeys.auth.me(), { staleTime: Number.POSITIVE_INFINITY })
  await mount(<QueryClientProvider client={client}>{page}</QueryClientProvider>)
  await settle()
}
const text = () => document.body.textContent ?? ""
const headings = () => [...document.querySelectorAll("h2, h3")].map((h) => h.textContent)
const card = (label: string) => {
  const found = [...document.querySelectorAll("button")].find(
    (b) => b.firstElementChild?.textContent === label,
  )
  if (!found) throw new Error(`no card ${label}`)
  return found
}
const shown = (label: string) => [...card(label).children].slice(1).map((e) => e.textContent)
const dateInput = (i: number) =>
  document.querySelectorAll<HTMLInputElement>('input[type="date"]')[i] as HTMLInputElement

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ now: new Date("2027-01-02T05:00:00Z"), toFake: ["Date"] })
  m.timeseries.mockResolvedValue([])
  m.summary.mockResolvedValue(figures())
  m.tasks.mockResolvedValue([])
  m.findings.mockResolvedValue({ clientsStopped: [], productsNeverOrdered: [] })
  m.bills.mockResolvedValue({ receivables: [] })
  m.rankings.mockResolvedValue([])
})
afterEach(async () => {
  await unmount()
  vi.useRealTimers()
})

it("sets each sales figure beside the month before", async () => {
  m.summary.mockImplementation(async (p) =>
    p.from === FEBRUARY.from
      ? figures({ totalSales: "112000000", totalSalesProfit: "11200000", totalPo: 6 })
      : figures({ totalSales: "100000000", totalSalesProfit: "20000000", totalPo: 4 }),
  )
  await open(<OperationsOverview />, "superadmin")
  expect(text()).toContain("1 Feb 2026 sampai 28 Feb 2026, dibandingkan dengan 1 Jan 2026")
  expect(shown("Nilai Penjualan")).toEqual(["Rp112.000.000", "Naik 12% dari Rp100Jt"])
  expect(shown("Margin Estimasi")).toEqual(["10%", "Sebelumnya 20%"])
  expect(shown("Purchase Order")).toEqual(["6", "Naik 50% dari 4"])
  expect(headings()).toContain("Margin Turun dari 20% ke 10%")
})

it("shows input staff no selling figure and asks for none", async () => {
  await open(<OperationsOverview />, "operational_input")
  expect(text()).not.toContain("Nilai Penjualan")
  expect(text()).not.toContain("Margin")
  expect(text()).not.toContain("Temuan dan Saran")
  expect(shown("Quotation Disetujui")).toEqual(["-"])
  expect(m.findings).not.toHaveBeenCalled()
  expect(m.rankings).not.toHaveBeenCalled()
  expect(m.timeseries.mock.calls.every(([metric]) => metric === "quotation")).toBe(true)
})

it.each([
  ["Nilai Penjualan", "/purchase-orders", "PENDING,UPLOADED,ON_PROGRESS,DELIVERED"],
  ["Quotation Disetujui", "/quotations", "accepted"],
  ["Margin Estimasi", "/profit-report", undefined],
])("opens the rows behind %s", async (label, to, status) => {
  await open(<OperationsOverview />, "operational")
  await click(card(label))
  const { search, ...rest } = router.navigate.mock.calls[0][0]
  expect(rest).toEqual({ to })
  expect(search).toEqual({ ...FEBRUARY, ...(status ? { status } : {}) })
})

it("compares paid money only once no bill is open", async () => {
  const bills = { invoiceStatuses: [invoices("paid", 3)] }
  m.summary.mockImplementation(async (p) =>
    figures({ ...bills, totalRevenue: p.from === FEBRUARY.from ? "50000000" : "100000000" }),
  )
  await open(<FinanceOverview />, "finance")
  expect(shown("Pendapatan")).toEqual(["Rp50.000.000", "Turun 50% dari Rp100Jt"])
  expect(text()).not.toContain("masih bisa naik")
  await unmount()

  bills.invoiceStatuses = [invoices("paid", 3), invoices("sent", 2), invoices("overdue", 1)]
  await open(<FinanceOverview />, "finance")
  expect(shown("Pendapatan")).toEqual(["Rp50.000.000", "Sebelumnya Rp100Jt"])
  expect(text()).toContain("Ada 3 invoice di periode ini yang belum dibayar")
})

it("adds up the cash of the next 30 days", async () => {
  m.bills.mockResolvedValue({
    receivables: [],
    payables: [],
    outlook: { balance: "1000000", receivable: "500000", payable: "2500000" },
  })
  await open(<FinanceOverview />, "superadmin")
  expect(text()).toContain("Perkiraan Saldo-Rp1.000.000")
  expect(headings()).toContain("Kas Bisa Kurang Rp1.000.000 dalam 30 Hari")
  // An empty list takes no room.
  expect(headings()).not.toContain("Vendor dengan Hutang Terbesar")
})

it("gives finance input only the bills to chase", async () => {
  const bill = { id: 3, name: "PT Laut", count: 1, amount: "900", lateAmount: "0", daysLate: 0 }
  m.bills.mockResolvedValue({ receivables: [{ ...bill, sharePct: 100 }] })
  await open(<FinanceOverview />, "finance_input")
  expect(headings()).toEqual(["Perlu Dikerjakan", "Klien dengan Piutang Terbesar"])
  expect(m.summary).not.toHaveBeenCalled()
})

it("applies valid days at once and explains the rest", async () => {
  await open(<OperationsOverview />, "superadmin")
  await type(dateInput(1), "2026-01-15")
  expect(router.navigate).not.toHaveBeenCalled()
  expect(text()).toContain("Tanggal akhir tidak boleh sebelum tanggal awal.")
  await type(dateInput(1), "")
  expect(text()).toContain("Isi tanggal mulai dan tanggal selesai.")
  await type(dateInput(1), "2026-03-31")
  const { search } = router.navigate.mock.calls[0][0]
  expect(search({ sort: "po" })).toEqual({ sort: "po", from: "2026-02-01", to: "2026-03-31" })
})

it("ranks what was sold, a hidden list for what was not", async () => {
  m.rankings.mockImplementation(async (subject) =>
    subject === "service" ? [] : [1, 2, 3, 4, 5].map((id) => ranked(id)),
  )
  await open(<TopRankings />, "superadmin", { ...FEBRUARY, sort: "profit" })
  expect(headings().slice(1)).toEqual(["Klien Teratas", "Barang Teratas", "Vendor Teratas"])
  // Vendors rank by purchase value.
  expect(m.rankings.mock.calls.map(([subject, sort]) => `${subject} ${sort}`)).toEqual([
    "client profit",
    "goods profit",
    "vendor value",
    "service profit",
  ])
  expect(text()).toContain("Nilai pembelian untuk PO, menurut harga beli.")
  expect(text()).toContain("Gabungan 5 teratas 50% dari total.")
  await click(button("Jumlah PO"))
  expect(router.navigate.mock.calls[0][0].search({ from: "2026-02-01" })).toEqual({
    from: "2026-02-01",
    sort: "po",
  })
})

it("says so when nothing was sold", async () => {
  await open(<TopRankings />, "finance")
  expect(text()).toContain("Belum ada penjualan di rentang tanggal ini.")
})

it("ignores a measure the role cannot see", async () => {
  await open(<TopRankings />, "operational_input", { ...FEBRUARY, sort: "profit" })
  expect(new Set(m.rankings.mock.calls.map(([, sort]) => sort))).toEqual(new Set(["po"]))
  expect(text()).not.toContain("Laba")
})

it("tells when the figures could not be read", async () => {
  m.summary.mockRejectedValue(new Error("502"))
  m.bills.mockRejectedValue(new Error("502"))
  await open(<FinanceOverview />, "finance")
  expect(document.querySelectorAll('[role="alert"]')).toHaveLength(2)
})
