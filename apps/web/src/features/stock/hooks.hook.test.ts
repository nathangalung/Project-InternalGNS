import { act } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "@/lib/api-client"
import { problem } from "@/test/problem"
import { invalidated, renderQueryHook, seed, settle, until } from "@/test/query"
import * as api from "./api"
import {
  useStockAdjust,
  useStockBalance,
  useStockList,
  useStockMovements,
  useStockOpening,
  useStockSummary,
  useStockTake,
} from "./hooks"

vi.mock("./api", async (importOriginal) => {
  const real = await importOriginal<typeof import("./api")>()
  return {
    stockKeys: real.stockKeys,
    list: vi.fn(),
    summary: vi.fn(),
    balance: vi.fn(),
    movements: vi.fn(),
    opening: vi.fn(),
    adjust: vi.fn(),
    take: vi.fn(),
  }
})

const m = vi.mocked(api)
const moved = [api.stockKeys.list({}), ["purchases", "by-po", 9], ["profit", "po", 9]]

beforeEach(() => vi.clearAllMocks())

const refused = new ApiError(422, problem(422), "x")
const stale = new ApiError(409, problem(409, { code: "version_conflict" }), "x")
const lost = new Error("Koneksi terputus.")

describe("stock reads", () => {
  it("lists, totals and opens a ledger", async () => {
    m.list.mockResolvedValue({ rows: [], total: 0 })
    m.summary.mockResolvedValue({ totalValue: "0" })
    m.balance.mockResolvedValue({ itemId: 5 } as never)
    m.movements.mockResolvedValue({ rows: [], total: 0 })
    const hooks = [
      renderQueryHook(() => useStockList({ q: "x" })),
      renderQueryHook(() => useStockSummary({ q: "x" })),
      renderQueryHook(() => useStockBalance(5, 2)),
      renderQueryHook(() => useStockMovements(5, 2, { limit: 10 })),
    ]
    for (const h of hooks) await until(() => expect(h.result.current.isSuccess).toBe(true))
    expect(m.movements).toHaveBeenCalledWith(5, 2, { limit: 10 })
  })
})

describe("stock writes", () => {
  it.each([
    [
      "opening",
      useStockOpening,
      () => m.opening,
      { itemId: 5, unitId: 2, qty: "1", unitCost: "1" },
    ],
    [
      "adjust",
      useStockAdjust,
      () => m.adjust,
      { itemId: 5, unitId: 2, expectedQty: "1", countedQty: "0", reason: "Rusak" },
    ],
    ["take", useStockTake, () => m.take, { poItemId: 9, qty: "1" }],
  ] as const)("%s refreshes stock, PO and profit", async (_n, hook, fn, input) => {
    fn().mockResolvedValue({ id: 1 } as never)
    const { qc, result } = renderQueryHook(() => hook())
    seed(qc, moved)
    await act(() => (result.current.mutateAsync as (i: typeof input) => Promise<unknown>)(input))
    expect(fn()).toHaveBeenCalledWith(input)
    expect(invalidated(qc, moved)).toEqual(moved)
  })
})

const useTake = () => {
  const take = useStockTake()
  return () => take.mutateAsync({ poItemId: 9, qty: "1" })
}
const useCount = () => {
  const adjust = useStockAdjust()
  const count = { itemId: 5, unitId: 2, expectedQty: "1", countedQty: "0", reason: "Rusak" }
  return () => adjust.mutateAsync(count)
}

describe("a failed stock write", () => {
  it.each([
    ["a refused take", useTake, refused],
    ["a take whose answer was lost", useTake, lost],
    ["a stale count", useCount, stale],
  ])("reloads what may have changed after %s", async (_name, hook, err) => {
    m.take.mockRejectedValue(err)
    m.adjust.mockRejectedValue(err)
    const { qc, result } = renderQueryHook(hook)
    seed(qc, moved)
    await settle(() => result.current())
    expect(invalidated(qc, moved)).toEqual(moved)
  })
})
