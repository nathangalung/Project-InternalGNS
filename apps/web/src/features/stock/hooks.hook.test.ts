import { act } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "@/lib/api-client"
import { problem } from "@/test/problem"
import { invalidated, renderQueryHook, seed, until } from "@/test/query"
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

describe("stock reads", () => {
  it("lists, totals and opens a ledger", async () => {
    m.list.mockResolvedValue({ rows: [], total: 0 })
    m.summary.mockResolvedValue({ totalValue: "0", productCount: 0 })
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

describe("refused take", () => {
  it("reloads what another user changed", async () => {
    const { qc, result } = renderQueryHook(() => useStockTake())
    seed(qc, moved)
    m.take.mockRejectedValueOnce(new ApiError(422, problem(422), "x"))
    await act(() => result.current.mutateAsync({ poItemId: 9, qty: "1" }).catch(() => undefined))
    expect(invalidated(qc, moved)).toEqual(moved)
    seed(qc, moved)
    m.take.mockRejectedValueOnce(new TypeError("offline"))
    await act(() => result.current.mutateAsync({ poItemId: 9, qty: "1" }).catch(() => undefined))
    expect(invalidated(qc, moved)).toEqual([])
  })
})

describe("stale adjustment", () => {
  it("reloads stock on a version conflict only", async () => {
    const input = { itemId: 5, unitId: 2, expectedQty: "1", countedQty: "0", reason: "Rusak" }
    const { qc, result } = renderQueryHook(() => useStockAdjust())
    seed(qc, moved)
    m.adjust.mockRejectedValueOnce(new ApiError(422, problem(422), "x"))
    await act(() => result.current.mutateAsync(input).catch(() => undefined))
    expect(invalidated(qc, moved)).toEqual([])
    m.adjust.mockRejectedValueOnce(
      new ApiError(409, problem(409, { code: "version_conflict" }), "x"),
    )
    await act(() => result.current.mutateAsync(input).catch(() => undefined))
    expect(invalidated(qc, moved)).toEqual(moved)
  })
})
