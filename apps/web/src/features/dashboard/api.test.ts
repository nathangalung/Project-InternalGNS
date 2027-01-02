import { beforeEach, describe, expect, it, vi } from "vitest"
import { apiRequest, downloadXlsx } from "@/lib/api-client"
import { bills, exportXlsx, findings, rankings, summary, tasks, timeseries } from "./api"

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  apiRequest: vi.fn(async () => undefined),
  apiList: vi.fn(async () => ({ rows: [], total: 0 })),
  downloadPdf: vi.fn(async () => {}),
  downloadXlsx: vi.fn(async () => {}),
  getRefreshToken: vi.fn(() => null),
}))

describe("dashboard api", () => {
  beforeEach(() => vi.clearAllMocks())

  const span = { from: "2026-01-01", to: "2026-03-01" }

  it.each<[string, () => Promise<unknown>, string]>([
    ["tasks", tasks, "/dashboard/tasks"],
    ["findings", findings, "/dashboard/findings"],
    ["bills", bills, "/dashboard/bills"],
    ["summary", () => summary(span), "/dashboard/summary?from=2026-01-01&to=2026-03-01"],
    [
      "timeseries",
      () => timeseries("profit", span, "day"),
      "/dashboard/timeseries?metric=profit&from=2026-01-01&to=2026-03-01&interval=day",
    ],
    [
      "rankings beside the span before",
      () => rankings("client", "value", span, { from: "2025-11-01", to: "2026-01-01" }),
      "/dashboard/rankings?subject=client&sort=value&from=2026-01-01&to=2026-03-01&prevFrom=2025-11-01&prevTo=2026-01-01",
    ],
  ])("reads the %s", async (_name, read, path) => {
    await read()
    expect(apiRequest).toHaveBeenCalledWith({ path })
  })

  it("names the export after its first and last day", async () => {
    await exportXlsx(span)
    expect(downloadXlsx).toHaveBeenCalledWith(
      "/dashboard/export.xlsx?from=2026-01-01&to=2026-03-01",
      "dashboard-export-2026-01-01_2026-02-28.xlsx",
    )
  })
})
