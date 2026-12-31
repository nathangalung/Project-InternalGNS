import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { apiList, apiRequest, downloadXlsx, fetchObjectUrl } from "@/lib/api-client"
import * as api from "./api"

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  apiRequest: vi.fn(async () => undefined),
  apiList: vi.fn(async () => ({ rows: [], total: 0 })),
  downloadXlsx: vi.fn(async () => {}),
  fetchObjectUrl: vi.fn(async () => "blob:x"),
}))

const account = { name: "BCA", openingBalance: "0", openingDate: "2026-12-01", isActive: true }
const opening = { clientId: 9, invoiceNo: "INV-1", invoiceDate: "2026-09-10", total: "100" }
const payment = { entryDate: "2026-12-01", amount: "100" }
const refund = { ...payment, direction: "in" }

describe("ledger api", () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.unstubAllGlobals())

  it.each<[string, () => Promise<unknown>, Parameters<typeof apiRequest>[0]]>([
    ["accounts", () => api.accounts(), { path: "/bank-accounts" }],
    [
      "createAccount",
      () => api.createAccount(account),
      { path: "/bank-accounts", method: "POST", body: account },
    ],
    [
      "updateAccount",
      () => api.updateAccount(2, account, 5),
      { path: "/bank-accounts/2", method: "PUT", body: account, headers: { "If-Match": "5" } },
    ],
    ["aging", () => api.aging("payables"), { path: "/payables/summary" }],
    ["payments", () => api.payments("receivables", 4), { path: "/receivables/4/payments" }],
    [
      "setPaymentSlip",
      () => api.setPaymentSlip(4, 9, { pphDocNo: "BP-1" }, 1),
      {
        path: "/receivables/4/payments/9/slip",
        method: "PUT",
        body: { pphDocNo: "BP-1" },
        headers: { "If-Match": "1" },
      },
    ],
    [
      "createOpening",
      () => api.createOpening(opening),
      { path: "/receivables", method: "POST", body: opening },
    ],
    ["deleteOpening", () => api.deleteOpening(4), { path: "/receivables/4", method: "DELETE" }],
    [
      "payInvoice",
      () => api.payInvoice(4, payment, 1),
      {
        path: "/receivables/4/payments",
        method: "POST",
        body: payment,
        headers: { "If-Match": "1" },
      },
    ],
    [
      "payPurchase",
      () => api.payPurchase(4, refund, 1),
      { path: "/payables/4/payments", method: "POST", body: refund, headers: { "If-Match": "1" } },
    ],
    [
      "setPurchaseTax",
      () => api.setPurchaseTax(4, { ppnAmount: "11" }, 0),
      {
        path: "/payables/4/tax",
        method: "PUT",
        body: { ppnAmount: "11" },
        headers: { "If-Match": "0" },
      },
    ],
    [
      "taxRecap",
      () => api.taxRecap({ dateFrom: "2026-12-01", dateTo: "2026-12-31" }),
      { path: "/tax-recap?dateFrom=2026-12-01&dateTo=2026-12-31" },
    ],
  ])("%s", async (_name, call, req) => {
    await call()
    expect(apiRequest).toHaveBeenCalledWith(req)
  })

  it("lists both sides with and without filters", async () => {
    await api.receivables()
    expect(apiList).toHaveBeenLastCalledWith({ path: "/receivables" })
    await api.payables({ state: "unpaid", late: 1 })
    expect(apiList).toHaveBeenLastCalledWith({ path: "/payables?state=unpaid&late=1" })
  })

  it("exports the shown period", async () => {
    await api.exportTax({ dateFrom: "2026-12-01" })
    expect(downloadXlsx).toHaveBeenCalledWith(
      "/tax-recap/export.xlsx?dateFrom=2026-12-01",
      "rekap-pajak.xlsx",
    )
  })

  it("opens a proof in a new tab, then frees it", async () => {
    vi.useFakeTimers()
    const open = vi.fn()
    vi.stubGlobal("window", { open })
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    vi.mocked(apiRequest).mockResolvedValueOnce({ downloadUrl: "/d" })
    await api.openProof(9)
    expect(apiRequest).toHaveBeenCalledWith({ path: "/cash-entries/9/proof/download-url" })
    expect(fetchObjectUrl).toHaveBeenCalledWith("/d")
    expect(open).toHaveBeenCalledWith("blob:x", "_blank", "noopener,noreferrer")
    vi.advanceTimersByTime(60_000)
    expect(revoke).toHaveBeenCalledWith("blob:x")
    vi.useRealTimers()
  })
})
