import { QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "@/lib/api-client"
import { toast } from "@/lib/toast"
import { button, byRole, click, mount, type, unmount } from "@/test/dom"
import { need } from "@/test/purchase-form"
import { testQueryClient } from "@/test/query"
import type { PurchaseNeedRow } from "@/types/api"
import * as api from "./api"
import BatchPurchaseModal from "./BatchPurchaseModal"
import { groupNeeds, isReadyGroup } from "./purchaseNeeds"

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  create: vi.fn(),
  needs: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: string }) => <span>{children}</span>,
}))
vi.mock("@/hooks/useNavTrail", () => ({ useTrailState: () => ({}) }))

const m = vi.mocked(api)
const rope = need
const bolt = { ...need, poItemId: 32, itemName: "Baut", vendorId: 6, vendorName: "Toko Jaya" }
const paint = { ...need, poItemId: 33, itemName: "Cat", vendorId: 8, vendorName: "Toko Murah" }

// Needs stored on the server.
let stored: PurchaseNeedRow[] = []
const onDone = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  stored = [rope, bolt, paint]
  m.needs.mockImplementation(async (p) => {
    const rows = stored.filter((n) => p?.ids?.includes(n.poItemId))
    return { rows, total: rows.length }
  })
  // An order takes the need.
  m.create.mockImplementation(async (input) => {
    order(input)
    return { id: 1, purchaseNo: "PB-00001/GNS/I/2027" } as never
  })
})
afterEach(unmount)

type Input = Parameters<typeof api.create>[0]

function order(input: Input) {
  const ids = input.lines.map((l) => l.poItemId)
  stored = stored.map((n) => (ids.includes(n.poItemId) ? { ...n, needQty: "0.000" } : n))
}

async function open(...rows: PurchaseNeedRow[]) {
  const groups = groupNeeds(rows).filter(isReadyGroup)
  await mount(
    <QueryClientProvider client={testQueryClient()}>
      <BatchPurchaseModal groups={groups} onDone={onDone} onClose={vi.fn()} />
    </QueryClientProvider>,
  )
}

const buy = () => click(button("Buat Nota"))
const alerts = () => byRole("alert").map((a) => a.textContent)
const ordered = () => m.create.mock.calls.map(([input]) => input.vendorId)

describe("several notas at once", () => {
  it("keeps the vendors after a refused nota and never orders the made nota again", async () => {
    m.create
      .mockImplementationOnce(async (input) => {
        order(input)
        return { id: 1, purchaseNo: "PB-00001/GNS/I/2027" } as never
      })
      .mockRejectedValueOnce(new ApiError(422, null, "Vendor ini sudah nonaktif."))
    await open(rope, bolt, paint)
    await buy()
    expect(alerts()).toEqual([
      "Sudah ada 1 nota yang dibuat. Nota Toko Jaya gagal: Vendor ini sudah nonaktif.",
    ])
    expect(onDone).not.toHaveBeenCalled()
    expect(document.body.textContent).not.toContain("Toko Baut")

    await buy()
    expect(ordered()).toEqual([4, 6, 6, 8])
    expect(toast.success).toHaveBeenCalledWith("Berhasil membuat 2 nota pembelian.")
    expect(onDone).toHaveBeenCalledOnce()
  })
})

describe("a single nota", () => {
  it("asks again once an order whose answer was lost took the need", async () => {
    m.create.mockImplementationOnce(async (input) => {
      order(input)
      throw new Error("Koneksi terputus. Data ini mungkin sudah tersimpan.")
    })
    await open(rope)
    await buy()
    expect(alerts()).toEqual([
      "Nota Toko Baut gagal: Koneksi terputus. Data ini mungkin sudah tersimpan.",
    ])
    await buy()
    expect(alerts()).toEqual([expect.stringContaining("baru berubah: Tali Tambat")])
    expect(m.create).toHaveBeenCalledTimes(1)
  })

  it("orders after a second press when the needs cannot be checked", async () => {
    m.needs.mockRejectedValue(new ApiError(500, null, "internal server error"))
    await open(rope)
    await buy()
    expect(alerts()).toEqual([expect.stringMatching(/^Kebutuhan terbaru tidak bisa dicek\./)])
    expect(m.create).not.toHaveBeenCalled()
    await buy()
    expect(m.create).toHaveBeenCalledOnce()
    expect(onDone).toHaveBeenCalledOnce()
  })

  it("refuses an arrival before today and keeps a later day", async () => {
    await open(rope)
    const arrival = document.querySelector('input[type="date"]') as HTMLInputElement
    await type(arrival, "2026-01-01")
    await buy()
    expect(byRole("alert")).toHaveLength(1)
    expect(m.needs).not.toHaveBeenCalled()
    await type(arrival, "2099-01-01")
    expect(byRole("alert")).toHaveLength(0)
    await buy()
    expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ expectedDate: "2099-01-01" }))
  })
})
