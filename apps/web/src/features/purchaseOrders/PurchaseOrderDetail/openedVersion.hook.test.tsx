import { QueryClientProvider } from "@tanstack/react-query"
import { act } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import * as purchasesApi from "@/features/purchases/api"
import { ApiError } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"
import { button, click, mount, rerender, settle, type, unmount } from "@/test/dom"
import { problem } from "@/test/problem"
import { testQueryClient } from "@/test/query"
import type { PurchaseOrderRow } from "@/types/api"
import * as poApi from "../api"
import type { PoRow } from "../types"
import UploadPoModal from "../UploadPoModal"
import PurchaseOrderDetail from "."
import CancelDeliveredModal from "./CancelDeliveredModal"

vi.mock("../api")
vi.mock("@/features/purchases/api")
vi.mock("@/lib/storage-upload", () => ({
  uploadWithFreshKey: vi.fn(async () => "po/3/cancel/a.pdf"),
}))
vi.mock("@/hooks/useNavTrail", () => ({ useNavTrail: () => ({ back: vi.fn() }) }))
vi.mock("./Header", () => ({ default: () => null }))
vi.mock("./CostSection", () => ({ default: () => null }))
vi.mock("./ProfitCard", () => ({ default: () => null }))
vi.mock("@/components/shared/EntityLink", () => ({ default: () => null }))
vi.mock("@/features/quotations/QuotationDetail/ProductTable", () => ({ default: () => null }))
// Picks client 2 at once.
vi.mock("@/features/quotations/ClientChangeModal", () => ({
  default: ({ onSave }: { onSave: (clientId: number, contactId: number) => void }) => (
    <button type="button" onClick={() => onSave(2, 9)}>
      Simpan Klien
    </button>
  ),
}))

afterEach(unmount)

describe("a dialog still open when the PO changed", () => {
  it("moves the client with the version it opened with", async () => {
    vi.mocked(poApi.listItems).mockResolvedValue([])
    vi.mocked(poApi.listHistory).mockResolvedValue([])
    vi.mocked(poApi.readiness).mockResolvedValue({ issues: [] })
    vi.mocked(poApi.changeClient).mockResolvedValue({ id: 3, rowVersion: 9 })
    const po = {
      id: 3,
      quotationId: 5,
      companyClientId: 1,
      companyName: "PT A",
      status: "UPLOADED",
      poDate: "2026-12-01",
      allowedTransitions: [],
      linesLocked: false,
      rowVersion: 7,
    } as unknown as PurchaseOrderRow
    const qc = testQueryClient()
    qc.setQueryData(queryKeys.auth.me(), { id: 1, role: "superadmin", name: "A" })
    const page = (row: PurchaseOrderRow) => (
      <QueryClientProvider client={qc}>
        <PurchaseOrderDetail po={row} onEdit={() => {}} />
      </QueryClientProvider>
    )
    await mount(page(po))
    await settle()
    await click(button("Ganti Klien"))
    await rerender(page({ ...po, companyClientId: 4, rowVersion: 8 }))
    await click(button("Simpan Klien"))
    expect(poApi.changeClient).toHaveBeenCalledWith(3, { clientId: 2, contactId: 9 }, 7)
  })

  it("sends the number and date with the version it opened with", async () => {
    const row = {
      id: 3,
      poNumber: "PO-1",
      poDate: "2026-12-01",
      client: "PT A",
      status: "UPLOADED",
      rowVersion: 7,
    } as PoRow
    const onSubmit = vi.fn(async () => null)
    const modal = (r: PoRow) => (
      <UploadPoModal row={r} hasExistingFile onClose={() => {}} onSubmit={onSubmit} />
    )
    await mount(modal(row))
    await rerender(modal({ ...row, poNumber: "PO-2", rowVersion: 8 }))
    await click(button("Simpan"))
    expect(onSubmit).toHaveBeenCalledWith(null, {
      poNumber: "PO-1",
      poDate: "2026-12-01",
      rowVersion: 7,
    })
  })

  it("keeps refusing the cancel of a delivered PO until it is opened again", async () => {
    const stale = new ApiError(409, problem(409, { code: "version_conflict" }), "x")
    vi.mocked(poApi.cancelDelivered).mockRejectedValue(stale)
    vi.mocked(purchasesApi.byPo).mockResolvedValue({ lines: [] } as never)
    const po = { id: 3, poNumber: "PO-1", rowVersion: 7 } as PurchaseOrderRow
    const qc = testQueryClient()
    const modal = (row: PurchaseOrderRow) => (
      <QueryClientProvider client={qc}>
        <CancelDeliveredModal po={row} onClose={() => {}} />
      </QueryClientProvider>
    )
    await mount(modal(po))
    await settle()
    await type(document.querySelector("textarea") as HTMLTextAreaElement, "Klien batal")
    const doc = document.querySelector('input[type="file"]') as HTMLInputElement
    Object.defineProperty(doc, "files", {
      value: [new File(["x"], "berita.pdf", { type: "application/pdf" })],
    })
    await act(async () => {
      doc.dispatchEvent(new Event("change", { bubbles: true }))
    })
    await click(button("Batalkan PO"))
    await rerender(modal({ ...po, rowVersion: 8 }))
    await click(button("Batalkan PO"))
    expect(vi.mocked(poApi.cancelDelivered).mock.calls.map((c) => c[2])).toEqual([7, 7])
  })
})
