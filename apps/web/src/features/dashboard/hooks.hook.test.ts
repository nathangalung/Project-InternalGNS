import { act, useSyncExternalStore } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "@/lib/toast"
import { renderQueryHook, throwingQueryClient, until } from "@/test/query"
import * as api from "./api"
import {
  useDashboardBills,
  useDashboardExport,
  useDashboardFigures,
  useDashboardFindings,
  useDashboardRange,
  useDashboardRankings,
  useDashboardSummary,
  useDashboardTasks,
  useDashboardTrend,
} from "./hooks"

// The URL search as a store.
let search: object = {}
const readers = new Set<() => void>()
const navigate = vi.fn((to: { search: (old: object) => object }) => {
  search = to.search(search)
  for (const r of readers) r()
})
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
  useSearch: () =>
    useSyncExternalStore(
      (r) => {
        readers.add(r)
        return () => readers.delete(r)
      },
      () => search,
    ),
}))
vi.mock("./api")
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const m = vi.mocked(api)

beforeEach(() => {
  vi.clearAllMocks()
  search = {}
})

const SPAN = { from: "2026-02-01", to: "2026-03-01" }
const BEFORE = { from: "2026-01-01", to: "2026-02-01" }

describe("dashboard queries", () => {
  it("reads a span and the span before", async () => {
    m.summary.mockImplementation(async (p) => ({ totalPo: p.from === SPAN.from ? 3 : 2 }) as never)
    const { result } = renderQueryHook(() => useDashboardFigures(SPAN, BEFORE))
    await until(() => expect(result.current.previous).toEqual({ totalPo: 2 }))
    expect(result.current.summary).toEqual({ totalPo: 3 })
    expect(result.current.isError).toBe(false)
  })

  it("reads the tasks", async () => {
    m.tasks.mockResolvedValue([{ key: "purchases_late", count: 1 }])
    const { result } = renderQueryHook(() => useDashboardTasks())
    await until(() => expect(result.current.data).toEqual([{ key: "purchases_late", count: 1 }]))
  })

  it("opens on the last 90 days and keeps a pick in the URL", () => {
    vi.useFakeTimers({ now: new Date("2027-01-02T05:00:00Z"), toFake: ["Date"] })
    search = { sort: "po" }
    const { result } = renderQueryHook(() => useDashboardRange())
    expect(result.current.period).toEqual({ from: "2026-10-04", to: "2027-01-03" })
    expect(result.current.before).toEqual({ from: "2026-07-05", to: "2026-10-04" })
    act(() => result.current.setRange({ from: "2026-02-01", to: "2026-02-28" }))
    expect(result.current.period).toEqual(SPAN)
    expect(result.current.before).toEqual(BEFORE)
    // The ranking keeps its measure.
    expect(search).toEqual({ sort: "po", from: "2026-02-01", to: "2026-02-28" })
    expect(navigate).toHaveBeenLastCalledWith(expect.objectContaining({ to: ".", replace: true }))
    act(() => result.current.setRange({ from: "2026-10-04", to: "2027-01-02" }))
    expect(search).toEqual({ sort: "po", from: undefined, to: undefined })
    vi.useRealTimers()
  })

  it("reads the bills", async () => {
    m.bills.mockResolvedValue({ receivables: [] })
    const { result } = renderQueryHook(() => useDashboardBills())
    await until(() => expect(result.current.data).toEqual({ receivables: [] }))
  })

  it("ranks a subject beside the span before", async () => {
    m.rankings.mockResolvedValue([])
    const { result } = renderQueryHook(() => useDashboardRankings("client", "po", SPAN, BEFORE))
    await until(() => expect(result.current.data).toEqual([]))
    expect(m.rankings).toHaveBeenCalledWith("client", "po", SPAN, BEFORE)
  })

  // Refused roles never ask.
  it("does not ask for findings the role cannot see", async () => {
    const { result } = renderQueryHook(() => [
      useDashboardFindings(false),
      useDashboardRankings("client", "value", SPAN, BEFORE, false),
    ])
    await until(() => expect(result.current.map((r) => r.fetchStatus)).toEqual(["idle", "idle"]))
    expect(m.findings).not.toHaveBeenCalled()
    expect(m.rankings).not.toHaveBeenCalled()
  })
})

describe("useDashboardTrend", () => {
  const answer = (rows: Record<string, { month: string; value: string }[]>) =>
    m.timeseries.mockImplementation(async (metric, p) => rows[`${metric} ${p.from}`] ?? [])

  it("draws days beside the span before", async () => {
    answer({
      "sales 2026-02-01": [{ month: "2026-02-02", value: "5" }],
      "sales 2026-01-01": [{ month: "2026-01-31", value: "9" }],
    })
    const { result } = renderQueryHook(() =>
      useDashboardTrend("sales", "Nilai Penjualan", SPAN, BEFORE),
    )
    await until(() => expect(result.current.comparison).toBe("Periode Sebelumnya"))
    expect(result.current.unit).toBe("Hari")
    expect(result.current.labels.slice(0, 2)).toEqual(["1 Feb", "2 Feb"])
    expect(result.current.series["Nilai Penjualan"].slice(0, 2)).toEqual([0, 5])
    expect(result.current.series["Periode Sebelumnya"][30]).toBe(9)
    expect(m.timeseries).toHaveBeenCalledWith("sales", SPAN, "day")
  })

  it("leaves the line out when the span before was empty", async () => {
    answer({ "quotation 2026-02-01": [{ month: "2026-02-02", value: "4" }] })
    const { result } = renderQueryHook(() =>
      useDashboardTrend("quotation", "Quotation", SPAN, BEFORE),
    )
    await until(() => expect(result.current.series.Quotation[1]).toBe(4))
    expect(result.current.comparison).toBeUndefined()
  })

  it("sets profit by month beside the delivered orders", async () => {
    const year = { from: "2026-01-01", to: "2027-01-01" }
    answer({ "profit_delivered 2026-01-01": [{ month: "2026-01", value: "7" }] })
    const { result } = renderQueryHook(() =>
      useDashboardTrend("profit", "Laba Bersih", year, { from: "2025-01-01", to: "2026-01-01" }),
    )
    await until(() => expect(result.current.comparison).toBe("Laba Bersih + PO Dikirim"))
    expect(result.current.series["Laba Bersih + PO Dikirim"][0]).toBe(7)
    expect(result.current.labels).toHaveLength(12)
    expect(m.timeseries).toHaveBeenCalledWith("profit_delivered", year, "month")
  })
})

describe("useDashboardExport", () => {
  it("flags the export while it runs and clears it after", async () => {
    let finish: () => void = () => {}
    m.exportXlsx.mockReturnValue(new Promise<void>((r) => (finish = r)))
    const { result } = renderQueryHook(() => useDashboardExport())
    let run: Promise<void> = Promise.resolve()
    act(() => {
      run = result.current.exportXlsx(SPAN)
    })
    expect(result.current.exporting).toBe(true)
    expect(m.exportXlsx).toHaveBeenCalledWith(SPAN)
    await act(async () => {
      finish()
      await run
    })
    expect(result.current.exporting).toBe(false)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("toasts fixed Indonesian copy instead of the English status", async () => {
    m.exportXlsx.mockRejectedValue(new Error("Forbidden"))
    const { result } = renderQueryHook(() => useDashboardExport())
    await act(() => result.current.exportXlsx(SPAN))
    expect(toast.error).toHaveBeenCalledWith("Gagal mengunduh Excel dashboard. Coba lagi.")
    expect(result.current.exporting).toBe(false)
  })
})

// Dashboards show their own error banner.
describe("dashboard failures", () => {
  it.each([
    ["summary", () => useDashboardSummary(SPAN)],
    ["findings", () => useDashboardFindings(true)],
    ["bills", () => useDashboardBills()],
    ["rankings", () => useDashboardRankings("client", "po", SPAN, BEFORE)],
    ["timeseries", () => useDashboardTrend("revenue", "Pendapatan", SPAN, BEFORE)],
  ] as const)("keeps a %s failure out of the route error boundary", async (call, hook) => {
    m[call].mockRejectedValue(new Error("502"))
    const { result } = renderQueryHook<{ isError: boolean }>(hook, throwingQueryClient())
    await until(() => expect(result.current.isError).toBe(true))
  })
})
