import { beforeEach, describe, expect, it, vi } from "vitest"
import * as ledger from "@/features/ledger/api"
import * as profit from "@/features/profit/api"
import * as purchases from "@/features/purchases/api"
import * as stock from "@/features/stock/api"
import { apiList } from "@/lib/api-client"

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  apiList: vi.fn(async () => ({ rows: [], total: 0 })),
}))

// The API's names, by glob.
const tables = import.meta.glob<Record<"purchases" | "stock" | "profit" | "ledger", string[]>>(
  "../../../api/internal/app/testdata/list_params.json",
  { eager: true, import: "default" },
)
const table = Object.values(tables)[0]

const page = { limit: 10, offset: 10 }
const purchaseParams: Required<purchases.PurchaseParams> = {
  q: "a",
  status: "ordered",
  vendorId: 1,
  dateFrom: "2026-01-01",
  dateTo: "2026-01-31",
  noReceipt: 1,
  sortBy: "date",
  sortDir: "asc",
  ...page,
}
const poProgressParams: Required<purchases.PoProgressParams> = {
  q: "a",
  state: "need",
  late: 1,
  sortBy: "done",
  sortDir: "asc",
  ...page,
}
const needParams: Required<purchases.NeedParams> = {
  q: "a",
  clientId: 1,
  poId: 1,
  itemId: 1,
  unitId: 1,
  ids: [1],
  linkable: 1,
  ...page,
}
const stockParams: Required<stock.StockParams> = {
  q: "a",
  empty: 1,
  sortBy: "qty",
  sortDir: "asc",
  ...page,
}
const profitParams: Required<profit.ProfitParams> = {
  dateFrom: "2026-01-01",
  dateTo: "2026-01-31",
  clientId: 1,
  label: "actual",
  sortBy: "date",
  sortDir: "asc",
  ...page,
}

const billParams: Required<ledger.BillParams> = {
  q: "a",
  state: "unpaid",
  late: 1,
  sortBy: "due",
  sortDir: "asc",
  ...page,
}

// Names every list call sent.
function sent(): string[] {
  const keys = vi
    .mocked(apiList)
    .mock.calls.flatMap(([o]) => [...new URL(o.path, "http://x").searchParams.keys()])
  return [...new Set(keys)].sort()
}

// The Go handlers share this.
describe("list query names match the API", () => {
  beforeEach(() => vi.clearAllMocks())

  it("purchases, PO progress and needs", async () => {
    await purchases.list(purchaseParams)
    await purchases.poProgress(poProgressParams)
    await purchases.needs(needParams)
    expect(sent()).toEqual(table.purchases)
  })

  it("stock", async () => {
    await stock.list(stockParams)
    expect(sent()).toEqual(table.stock)
  })

  it("ledger", async () => {
    await ledger.receivables(billParams)
    await ledger.payables(billParams)
    expect([...sent(), "dateFrom", "dateTo"].sort()).toEqual(table.ledger)
    const tax: Required<ledger.TaxParams> = { dateFrom: "2026-01-01", dateTo: "2026-01-31" }
    expect(Object.keys(tax)).toEqual(["dateFrom", "dateTo"])
  })

  it("profit", async () => {
    await profit.report(profitParams)
    expect(sent()).toEqual(table.profit)
  })
})
