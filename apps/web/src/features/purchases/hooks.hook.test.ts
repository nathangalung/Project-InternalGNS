import { act } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"
import { problem } from "@/test/problem"
import { invalidated, renderQueryHook, seed, until } from "@/test/query"
import type { PurchaseInput } from "@/types/api"
import * as api from "./api"
import {
  useChangePurchaseStatus,
  useMoveToStock,
  useNeeds,
  usePoCoverage,
  usePurchase,
  usePurchaseHistory,
  usePurchases,
  useSavePurchase,
} from "./hooks"

vi.mock("./api", async (importOriginal) => {
  const real = await importOriginal<typeof import("./api")>()
  return {
    purchaseKeys: real.purchaseKeys,
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    changeStatus: vi.fn(),
    moveToStock: vi.fn(),
    history: vi.fn(),
    needs: vi.fn(),
    byPo: vi.fn(),
  }
})

const m = vi.mocked(api)
const input = {
  vendorId: 1,
  purchaseDate: "2026-12-01",
  shippingCost: "0",
  lines: [],
} as PurchaseInput
// What every write must refresh.
const moved = [
  api.purchaseKeys.list({}),
  ["stock", "list", {}],
  ["profit", "report"],
  queryKeys.purchaseOrders.detail(9),
  queryKeys.items.detail(5),
]

beforeEach(() => vi.clearAllMocks())

describe("purchase reads", () => {
  it("lists, opens and reads history", async () => {
    m.list.mockResolvedValue({ rows: [], total: 0 })
    m.get.mockResolvedValue({ id: 7 } as never)
    m.history.mockResolvedValue([])
    const l = renderQueryHook(() => usePurchases({ q: "x" }))
    const d = renderQueryHook(() => usePurchase(7))
    const h = renderQueryHook(() => usePurchaseHistory(7))
    await until(() => expect(l.result.current.isSuccess).toBe(true))
    await until(() => expect(d.result.current.data).toEqual({ id: 7 }))
    await until(() => expect(h.result.current.isSuccess).toBe(true))
    expect(m.list).toHaveBeenCalledWith({ q: "x" })
  })

  it("reads needs and coverage only when asked", async () => {
    m.needs.mockResolvedValue({ rows: [], total: 0 })
    m.byPo.mockResolvedValue({ poId: 9, lines: [] })
    expect(renderQueryHook(() => useNeeds(null)).result.current.fetchStatus).toBe("idle")
    expect(renderQueryHook(() => usePurchase(undefined)).result.current.fetchStatus).toBe("idle")
    expect(renderQueryHook(() => usePoCoverage(undefined)).result.current.fetchStatus).toBe("idle")
    const n = renderQueryHook(() => useNeeds({ ids: [3] }))
    const c = renderQueryHook(() => usePoCoverage(9))
    await until(() => expect(n.result.current.isSuccess).toBe(true))
    await until(() => expect(c.result.current.isSuccess).toBe(true))
    expect(m.needs).toHaveBeenCalledWith({ ids: [3] })
    expect(m.byPo).toHaveBeenCalledWith(9)
  })
})

describe("purchase writes", () => {
  it("creates, edits and refreshes every view", async () => {
    m.create.mockResolvedValue({ id: 1 } as never)
    m.update.mockResolvedValue({ id: 1 } as never)
    const { qc, result } = renderQueryHook(() => useSavePurchase())
    seed(qc, moved)
    await act(() => result.current.mutateAsync({ input }))
    expect(m.create).toHaveBeenCalledWith(input)
    await act(() => result.current.mutateAsync({ id: 1, rowVersion: 2, input }))
    expect(m.update).toHaveBeenCalledWith(1, input, 2)
    expect(invalidated(qc, moved)).toEqual(moved)
  })

  it("moves status and to stock", async () => {
    m.changeStatus.mockResolvedValue({ id: 1 } as never)
    m.moveToStock.mockResolvedValue({ id: 1 } as never)
    const s = renderQueryHook(() => useChangePurchaseStatus())
    await act(() =>
      s.result.current.mutateAsync({ id: 1, rowVersion: 3, input: { to: "received" } }),
    )
    expect(m.changeStatus).toHaveBeenCalledWith(1, { to: "received" }, 3)
    const mv = renderQueryHook(() => useMoveToStock())
    seed(mv.qc, moved)
    await act(() => mv.result.current.mutateAsync({ id: 1, lineId: 4, qty: "2", rowVersion: 3 }))
    expect(m.moveToStock).toHaveBeenCalledWith(1, 4, { qty: "2" }, 3)
    expect(invalidated(mv.qc, moved)).toEqual(moved)

    // A refusal reloads the figures.
    seed(mv.qc, moved)
    m.moveToStock.mockRejectedValueOnce(new ApiError(409, problem(409), "x"))
    await act(() =>
      mv.result.current
        .mutateAsync({ id: 1, lineId: 4, qty: "2", rowVersion: 3 })
        .catch(() => undefined),
    )
    expect(invalidated(mv.qc, moved)).toEqual(moved)
  })
})
