import { act } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderQueryHook, until } from "@/test/query"
import * as api from "./api"
import { usePoProfit, useProfitReport, useProfitSummary } from "./hooks"

vi.mock("./api")

const m = vi.mocked(api)

beforeEach(() => vi.clearAllMocks())

describe("profit queries", () => {
  it("reads a PO only when shown", async () => {
    m.poProfit.mockResolvedValue({ poId: 3 } as never)
    const off = renderQueryHook(() => usePoProfit(3, false))
    await act(async () => {})
    expect(off.result.current.fetchStatus).toBe("idle")
    const on = renderQueryHook(() => usePoProfit(3, true))
    await until(() => expect(on.result.current.data).toEqual({ poId: 3 }))
    expect(m.poProfit).toHaveBeenCalledWith(3)
  })

  it("lists and totals the report", async () => {
    m.report.mockResolvedValue({ rows: [], total: 0 })
    m.summary.mockResolvedValue({ salesValue: "0" } as never)
    const r = renderQueryHook(() => useProfitReport({ clientId: 2, limit: 10 }))
    const s = renderQueryHook(() => useProfitSummary({ clientId: 2 }))
    await until(() => expect(r.result.current.isSuccess).toBe(true))
    await until(() => expect(s.result.current.isSuccess).toBe(true))
    expect(m.report).toHaveBeenCalledWith({ clientId: 2, limit: 10 })
    expect(m.summary).toHaveBeenCalledWith({ clientId: 2 })
  })
})
