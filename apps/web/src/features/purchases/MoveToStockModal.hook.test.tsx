import { QueryClientProvider, useQuery } from "@tanstack/react-query"
import { afterEach, expect, it, vi } from "vitest"
import { button, byRole, click, mount, type, unmount } from "@/test/dom"
import { testQueryClient, until } from "@/test/query"
import type { PurchaseRow } from "@/types/api"
import * as api from "./api"
import MoveToStockModal from "./MoveToStockModal"

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  get: vi.fn(),
  moveToStock: vi.fn(),
}))

const m = vi.mocked(api)
afterEach(unmount)

// Live props, as the detail page.
function Page() {
  const { data } = useQuery({ queryKey: api.purchaseKeys.detail(7), queryFn: () => api.get(7) })
  const [line] = data?.lines ?? []
  if (!data || !line) return null
  return (
    <MoveToStockModal
      purchaseId={7}
      rowVersion={data.rowVersion}
      status={data.status}
      line={{ id: 1, itemName: "Tali", unitCode: "PCS", qty: line.poQty ?? "0" }}
      onClose={vi.fn()}
    />
  )
}

it("moves the goods once when the answer was lost and the user presses again", async () => {
  const stored = { rowVersion: 3, poQty: 10 }
  m.get.mockImplementation(
    async () =>
      ({
        id: 7,
        status: "received",
        rowVersion: stored.rowVersion,
        lines: [{ id: 1, poQty: String(stored.poQty) }],
      }) as unknown as PurchaseRow,
  )
  m.moveToStock.mockImplementation(async (_id, _line, body, rowVersion) => {
    if (rowVersion !== stored.rowVersion) throw new Error("Data ini baru saja diubah.")
    stored.rowVersion += 1
    stored.poQty -= Number(body.qty)
    throw new Error("Koneksi terputus. Data ini mungkin sudah tersimpan.")
  })
  await mount(
    <QueryClientProvider client={testQueryClient()}>
      <Page />
    </QueryClientProvider>,
  )
  await until(() => expect(byRole("dialog")).toHaveLength(1))
  await type(document.querySelector("input") as HTMLInputElement, "4")
  await click(button("Pindahkan"))
  // The page shows what is left.
  await until(() => expect(document.body.textContent).toContain("bagian PO 6 PCS"))
  await click(button("Pindahkan"))
  expect(stored.poQty).toBe(6)
})
