import { beforeEach, describe, expect, it, vi } from "vitest"
import { apiList, apiRequest } from "@/lib/api-client"
import type { PurchaseInput } from "@/types/api"
import * as api from "./api"

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  apiRequest: vi.fn(async () => undefined),
  apiList: vi.fn(async () => ({ rows: [], total: 0 })),
}))

const input: PurchaseInput = {
  vendorId: 3,
  purchaseDate: "2026-12-01",
  shippingCost: "0",
  lines: [{ itemId: 5, unitId: 1, qty: "2", unitPrice: "1000" }],
}

describe("purchases api", () => {
  beforeEach(() => vi.clearAllMocks())

  it("lists with and without filters", async () => {
    await api.list()
    expect(apiList).toHaveBeenLastCalledWith({ path: "/purchases" })
    await api.list({
      q: "PB",
      status: "ordered,received",
      vendorId: 3,
      dateFrom: "2026-12-01",
      dateTo: "2026-12-31",
      sortBy: "total",
      sortDir: "asc",
      limit: 10,
      offset: 20,
    })
    expect(apiList).toHaveBeenLastCalledWith({
      path: "/purchases?q=PB&status=ordered%2Creceived&vendorId=3&dateFrom=2026-12-01&dateTo=2026-12-31&sortBy=total&sortDir=asc&limit=10&offset=20",
    })
  })

  it("lists needs by PO line ids", async () => {
    await api.needs()
    expect(apiList).toHaveBeenLastCalledWith({ path: "/purchases/needs" })
    await api.needs({
      q: "tali",
      clientId: 4,
      poId: 9,
      itemId: 5,
      unitId: 2,
      ids: [3, 5],
      limit: 200,
    })
    expect(apiList).toHaveBeenLastCalledWith({
      path: "/purchases/needs?q=tali&clientId=4&poId=9&itemId=5&unitId=2&ids=3%2C5&limit=200",
    })
  })

  it.each<[string, () => Promise<unknown>, Parameters<typeof apiRequest>[0]]>([
    ["get", () => api.get(7), { path: "/purchases/7" }],
    ["create", () => api.create(input), { path: "/purchases", method: "POST", body: input }],
    [
      "update",
      () => api.update(7, input, 2),
      { path: "/purchases/7", method: "PUT", body: input, headers: { "If-Match": "2" } },
    ],
    [
      "status",
      () => api.changeStatus(7, { to: "cancelled", reason: "Batal" }, 4),
      {
        path: "/purchases/7/status",
        method: "PATCH",
        body: { to: "cancelled", reason: "Batal" },
        headers: { "If-Match": "4" },
      },
    ],
    [
      "move to stock",
      () => api.moveToStock(7, 11, { qty: "5" }, 3),
      {
        path: "/purchases/7/lines/11/to-stock",
        method: "POST",
        body: { qty: "5" },
        headers: { "If-Match": "3" },
      },
    ],
    ["history", () => api.history(7), { path: "/purchases/7/history" }],
    ["by PO", () => api.byPo(9), { path: "/purchases/by-po/9" }],
    [
      "receipt upload",
      () => api.presignReceiptUpload(7, "nota a.pdf"),
      { path: "/purchases/7/receipt/upload-url?fileName=nota+a.pdf" },
    ],
    [
      "receipt download",
      () => api.presignReceiptDownload(7),
      { path: "/purchases/7/receipt/download-url" },
    ],
    [
      "receipt attach",
      () => api.attachReceipt(7, "purchases/7/1-a.pdf"),
      {
        path: "/purchases/7/receipt",
        method: "PATCH",
        body: { objectKey: "purchases/7/1-a.pdf" },
      },
    ],
  ])("%s", async (_name, call, req) => {
    await call()
    expect(apiRequest).toHaveBeenCalledWith(req)
  })

  it("keys share one prefix", () => {
    for (const key of [
      api.purchaseKeys.list({}),
      api.purchaseKeys.detail(1),
      api.purchaseKeys.history(1),
      api.purchaseKeys.needs({}),
      api.purchaseKeys.byPo(1),
    ]) {
      expect(key[0]).toBe(api.purchaseKeys.all[0])
    }
  })
})
