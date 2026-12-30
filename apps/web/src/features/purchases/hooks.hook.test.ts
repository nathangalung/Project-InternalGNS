import { act } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import { problem } from "@/test/problem"
import { invalidated, renderQueryHook, seed, until } from "@/test/query"
import type { PurchaseInput, PurchaseRow } from "@/types/api"
import * as api from "./api"
import {
  useChangePurchaseStatus,
  useMoveToStock,
  useNeeds,
  usePoCoverage,
  usePoOrders,
  usePurchase,
  usePurchaseHistory,
  usePurchaseMove,
  usePurchases,
  useReceiptUrl,
  useSavePurchase,
  useUploadReceipt,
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
    orders: vi.fn(),
    presignReceiptUpload: vi.fn(),
    presignReceiptDownload: vi.fn(),
    attachReceipt: vi.fn(),
  }
})

vi.mock("@/lib/storage-upload", () => ({
  uploadWithFreshKey: vi.fn(async (presign: () => Promise<{ objectKey: string }>) => {
    return (await presign()).objectKey
  }),
}))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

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
    m.byPo.mockResolvedValue({ poId: 9 } as never)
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
      s.result.current.mutateAsync({ p: { id: 1, rowVersion: 3 }, input: { to: "received" } }),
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

describe("purchase monitoring", () => {
  const nota = { id: 7, rowVersion: 3, status: "ordered", late: false } as PurchaseRow

  it("lists POs and reads a file only when asked", async () => {
    m.orders.mockResolvedValue({ rows: [], total: 0 })
    m.presignReceiptDownload.mockResolvedValue({ downloadUrl: "/x", expiresAt: 1 })
    const o = renderQueryHook(() => usePoOrders({ late: 1 }))
    expect(renderQueryHook(() => useReceiptUrl(7, null)).result.current.fetchStatus).toBe("idle")
    const f = renderQueryHook(() => useReceiptUrl(7, "purchases/7/1-a.pdf"))
    await until(() => expect(o.result.current.isSuccess).toBe(true))
    await until(() => expect(f.result.current.data?.downloadUrl).toBe("/x"))
    expect(m.orders).toHaveBeenCalledWith({ late: 1 })
  })

  it.each([
    ["shipped", "Status menjadi Dikirim."],
    ["ordered", "Status kembali ke Dipesan."],
    ["received", "Barang diterima."],
    ["cancelled", "Pembelian dibatalkan."],
  ] as const)("moves to %s and says so", async (to, text) => {
    m.changeStatus.mockResolvedValue({ ...nota, lines: [] })
    const { result } = renderQueryHook(() => usePurchaseMove())
    await act(() => result.current.run(nota, to))
    expect(m.changeStatus).toHaveBeenCalledWith(7, { to }, 3)
    expect(toast.success).toHaveBeenCalledWith(text)
  })

  it("says a stale or refused move", async () => {
    const { result } = renderQueryHook(() => usePurchaseMove())
    m.changeStatus.mockRejectedValueOnce(
      new ApiError(409, problem(409, { code: "version_conflict" }), "x"),
    )
    await act(() => result.current.run(nota, "shipped"))
    expect(toast.error).toHaveBeenLastCalledWith(expect.stringMatching(/baru saja berubah/))
    m.changeStatus.mockRejectedValueOnce(new ApiError(422, null, "Tidak bisa."))
    await act(() => result.current.run(nota, "shipped"))
    expect(toast.error).toHaveBeenLastCalledWith("Tidak bisa.")
  })

  it("uploads the nota, then receives at the new version", async () => {
    const file = new File(["x"], "a.pdf", { type: "application/pdf" })
    m.presignReceiptUpload.mockResolvedValue({ objectKey: "purchases/7/1-a.pdf" } as never)
    m.attachReceipt.mockResolvedValue(undefined)
    m.changeStatus.mockResolvedValue({ ...nota, lines: [] })
    m.get.mockResolvedValueOnce(nota).mockResolvedValueOnce({ ...nota, rowVersion: 4 })
    const { result } = renderQueryHook(() => usePurchaseMove())
    await expect(act(() => result.current.run(nota, "received", file))).resolves.toBe(true)
    expect(m.changeStatus).toHaveBeenLastCalledWith(7, { to: "received" }, 4)

    // Another user's save stops it.
    m.changeStatus.mockClear()
    m.get.mockResolvedValueOnce(nota).mockResolvedValueOnce({ ...nota, rowVersion: 5 })
    await expect(act(() => result.current.run(nota, "received", file))).resolves.toBe(false)
    expect(m.changeStatus).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenLastCalledWith(expect.stringMatching(/baru saja berubah/))

    // A stale page uploads nothing.
    m.attachReceipt.mockClear()
    m.get.mockResolvedValueOnce({ ...nota, rowVersion: 4 })
    await expect(act(() => result.current.run(nota, "received", file))).resolves.toBe(false)
    expect(m.attachReceipt).not.toHaveBeenCalled()
  })

  it("uploads a nota file and refuses other types", async () => {
    m.presignReceiptUpload.mockResolvedValue({ objectKey: "purchases/7/1-a.pdf" } as never)
    m.attachReceipt.mockResolvedValue(undefined)
    const { qc, result } = renderQueryHook(() => useUploadReceipt())
    seed(qc, [api.purchaseKeys.detail(7)])
    const file = new File(["x"], "a.pdf", { type: "application/pdf" })
    await act(() => result.current.mutateAsync({ id: 7, file }))
    expect(m.attachReceipt).toHaveBeenCalledWith(7, "purchases/7/1-a.pdf")
    expect(invalidated(qc, [api.purchaseKeys.detail(7)])).toHaveLength(1)
    const sheet = new File(["x"], "a.xlsx")
    await act(() => result.current.mutateAsync({ id: 7, file: sheet }).catch(() => undefined))
    expect(m.attachReceipt).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/^Format berkas nota/))
  })
})
