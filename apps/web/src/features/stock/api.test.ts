import { beforeEach, describe, expect, it, vi } from "vitest"
import { apiList, apiRequest } from "@/lib/api-client"
import * as api from "./api"

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  apiRequest: vi.fn(async () => undefined),
  apiList: vi.fn(async () => ({ rows: [], total: 0 })),
}))

describe("stock api", () => {
  beforeEach(() => vi.clearAllMocks())

  it("lists and totals with the same filter", async () => {
    await api.list()
    expect(apiList).toHaveBeenLastCalledWith({ path: "/stock" })
    const params: api.StockParams = {
      q: "tali",
      empty: 1,
      sortBy: "value",
      sortDir: "desc",
      limit: 10,
      offset: 10,
    }
    await api.list(params)
    expect(apiList).toHaveBeenLastCalledWith({
      path: "/stock?q=tali&empty=1&sortBy=value&sortDir=desc&limit=10&offset=10",
    })
    await api.summary(params)
    expect(apiRequest).toHaveBeenLastCalledWith({ path: "/stock/summary?q=tali&empty=1" })
    await api.summary()
    expect(apiRequest).toHaveBeenLastCalledWith({ path: "/stock/summary" })
  })

  it("reads a single balance and its ledger", async () => {
    await api.balance(5, 2)
    expect(apiRequest).toHaveBeenLastCalledWith({ path: "/stock/5/2" })
    await api.movements(5, 2)
    expect(apiList).toHaveBeenLastCalledWith({ path: "/stock/5/2/movements" })
    await api.movements(5, 2, { limit: 15, offset: 15 })
    expect(apiList).toHaveBeenLastCalledWith({ path: "/stock/5/2/movements?limit=15&offset=15" })
  })

  it.each<[string, () => Promise<unknown>, Parameters<typeof apiRequest>[0]]>([
    [
      "opening",
      () => api.opening({ itemId: 5, unitId: 2, qty: "3", unitCost: "100" }),
      {
        path: "/stock/opening",
        method: "POST",
        body: { itemId: 5, unitId: 2, qty: "3", unitCost: "100" },
      },
    ],
    [
      "adjust",
      () =>
        api.adjust({ itemId: 5, unitId: 2, expectedQty: "3", countedQty: "2", reason: "Rusak" }),
      {
        path: "/stock/adjustments",
        method: "POST",
        body: { itemId: 5, unitId: 2, expectedQty: "3", countedQty: "2", reason: "Rusak" },
      },
    ],
    [
      "take",
      () => api.take({ poItemId: 9, qty: "1" }),
      { path: "/stock/takes", method: "POST", body: { poItemId: 9, qty: "1" } },
    ],
  ])("%s", async (_name, call, req) => {
    await call()
    expect(apiRequest).toHaveBeenCalledWith(req)
  })

  it("keys share a prefix", () => {
    for (const key of [
      api.stockKeys.list({}),
      api.stockKeys.summary({}),
      api.stockKeys.balance(1, 1),
      api.stockKeys.movements(1, 1, {}),
    ]) {
      expect(key[0]).toBe(api.stockKeys.all[0])
    }
  })
})
