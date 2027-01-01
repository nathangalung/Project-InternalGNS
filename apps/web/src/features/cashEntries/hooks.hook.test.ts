import { act } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { queryKeys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import { invalidated, renderQueryHook, seed, settle, until } from "@/test/query"
import type { CashEntryInput } from "@/types/api"
import * as api from "./api"
import {
  useCashCategories,
  useCashEntries,
  useCashHistory,
  useCashSummary,
  useDeleteCashEntry,
  useDeletedCashEntries,
  useSaveCashEntry,
} from "./hooks"

vi.mock("./api")
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const m = vi.mocked(api)
const listKey = queryKeys.cashEntries.list({})
const input: CashEntryInput = {
  entryDate: "2026-09-15",
  direction: "in",
  category: "Modal",
  amount: "100",
  description: "Setoran",
}

beforeEach(() => vi.clearAllMocks())

describe("cash entry queries", () => {
  it("lists, totals and suggests", async () => {
    m.list.mockResolvedValue({ rows: [], total: 0 })
    m.summary.mockResolvedValue({ totalIn: "0", totalOut: "0", net: "0" })
    m.categories.mockResolvedValue(["Modal"])
    const l = renderQueryHook(() => useCashEntries({ q: "x" }))
    const s = renderQueryHook(() => useCashSummary({ q: "x" }))
    const c = renderQueryHook(() => useCashCategories())
    await until(() => expect(l.result.current.isSuccess).toBe(true))
    await until(() => expect(s.result.current.isSuccess).toBe(true))
    await until(() => expect(c.result.current.data).toEqual(["Modal"]))
    expect(m.list).toHaveBeenCalledWith({ q: "x" })
    expect(m.summary).toHaveBeenCalledWith({ q: "x" })
  })
})

describe("cash entry writes", () => {
  it("creates without an id and edits with its version", async () => {
    m.create.mockResolvedValue({ id: 1 } as never)
    m.update.mockResolvedValue({ id: 1 } as never)
    const { qc, result } = renderQueryHook(() => useSaveCashEntry())
    seed(qc, [listKey])
    await act(() => result.current.mutateAsync({ input }))
    expect(m.create).toHaveBeenCalledWith(input)
    await act(() => result.current.mutateAsync({ id: 1, rowVersion: 3, input }))
    expect(m.update).toHaveBeenCalledWith(1, input, 3)
    expect(invalidated(qc, [listKey])).toEqual([listKey])
  })

  it("shows an entry stored before its answer was lost", async () => {
    const rows: { id: number }[] = []
    m.list.mockImplementation(async () => ({ rows: [...rows], total: rows.length }) as never)
    m.create.mockImplementation(async () => {
      rows.push({ id: 1 })
      throw new Error("Koneksi terputus.")
    })
    const { result } = renderQueryHook(() => ({
      list: useCashEntries({}),
      save: useSaveCashEntry(),
    }))
    await until(() => expect(result.current.list.data?.total).toBe(0))
    await settle(() => result.current.save.mutateAsync({ input }))
    await until(() => expect(result.current.list.data?.rows).toEqual([{ id: 1 }]))
  })

  it("deletes and says so, or says why not", async () => {
    m.remove.mockResolvedValue()
    const { qc, result } = renderQueryHook(() => useDeleteCashEntry())
    seed(qc, [listKey])
    await act(() => result.current.mutateAsync(1))
    expect(toast.success).toHaveBeenCalledWith("Catatan kas dihapus.")
    expect(invalidated(qc, [listKey])).toEqual([listKey])

    seed(qc, [listKey])
    m.remove.mockRejectedValue(new Error("offline"))
    await act(async () => {
      await result.current.mutateAsync(2).catch(() => {})
    })
    expect(toast.error).toHaveBeenCalledWith("offline")
    expect(invalidated(qc, [listKey])).toEqual([listKey])
  })
})

describe("cash entry trail", () => {
  it("reads an entry's history only with an id", async () => {
    m.history.mockResolvedValue([])
    const none = renderQueryHook(() => useCashHistory(undefined))
    expect(none.result.current.fetchStatus).toBe("idle")
    const h = renderQueryHook(() => useCashHistory(4))
    await until(() => expect(h.result.current.isSuccess).toBe(true))
    expect(m.history).toHaveBeenCalledWith(4)
  })

  it("pages deleted entries", async () => {
    m.deleted.mockResolvedValue({ rows: [], total: 0 })
    const d = renderQueryHook(() => useDeletedCashEntries({ limit: 10, offset: 0 }))
    await until(() => expect(d.result.current.isSuccess).toBe(true))
    expect(m.deleted).toHaveBeenCalledWith({ limit: 10, offset: 0 })
  })
})
