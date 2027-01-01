import { beforeEach, describe, expect, it, vi } from "vitest"
import { apiList, apiRequest, downloadXlsx } from "@/lib/api-client"
import * as api from "./api"

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  apiRequest: vi.fn(async () => undefined),
  apiList: vi.fn(async () => ({ rows: [], total: 0 })),
  downloadXlsx: vi.fn(async () => {}),
}))

const filter: api.ProfitParams = {
  dateFrom: "2026-01-01",
  dateTo: "2026-06-30",
  clientId: 8,
  label: "actual",
  sortBy: "margin",
  sortDir: "asc",
  limit: 10,
  offset: 10,
}

const filterQs =
  "dateFrom=2026-01-01&dateTo=2026-06-30&clientId=8&label=actual&sortBy=margin&sortDir=asc"

describe("profit api", () => {
  beforeEach(() => vi.clearAllMocks())

  it("reads a single PO", async () => {
    await api.poProfit(5)
    expect(apiRequest).toHaveBeenLastCalledWith({ path: "/profit/purchase-orders/5" })
  })

  it("lists the report with and without filters", async () => {
    await api.report()
    expect(apiList).toHaveBeenLastCalledWith({ path: "/profit/report" })
    await api.report(filter)
    expect(apiList).toHaveBeenLastCalledWith({
      path: `/profit/report?${filterQs}&limit=10&offset=10`,
    })
  })

  it("totals and exports without the page", async () => {
    await api.summary(filter)
    expect(apiRequest).toHaveBeenLastCalledWith({ path: `/profit/report/summary?${filterQs}` })
    await api.summary()
    expect(apiRequest).toHaveBeenLastCalledWith({ path: "/profit/report/summary" })
    await api.exportXlsx(filter)
    expect(downloadXlsx).toHaveBeenLastCalledWith(
      `/profit/report/export.xlsx?${filterQs}`,
      "profit-report-export.xlsx",
    )
    await api.exportXlsx()
    expect(downloadXlsx).toHaveBeenLastCalledWith(
      "/profit/report/export.xlsx",
      "profit-report-export.xlsx",
    )
  })
})
