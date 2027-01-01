import { QueryClientProvider } from "@tanstack/react-query"
import { afterEach, expect, it, vi } from "vitest"
import * as unitsApi from "@/features/units/api"
import { queryKeys } from "@/lib/query-keys"
import { button, click, mount, settle, unmount } from "@/test/dom"
import { testQueryClient } from "@/test/query"
import type { PurchaseOrderRow } from "@/types/api"
import * as poApi from "./api"
import PurchaseOrderEdit from "./PurchaseOrderEdit"

const guard = vi.hoisted(() => ({ dirty: false }))

vi.mock("./api")
vi.mock("@/features/units/api")
vi.mock("@/features/clients/api")
vi.mock("@/features/items/api")
vi.mock("@/features/vendors/api")
vi.mock("@/features/purchases/api")
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/hooks/useNavTrail", () => ({
  useNavTrail: () => ({ leaveTo: vi.fn() }),
  useTrailState: () => ({}),
}))
vi.mock("@/components/shared/NavTrail", () => ({ default: () => null }))
vi.mock("@/hooks/useUnsavedGuard", () => ({
  useUnsavedGuard: (dirty: boolean) => {
    guard.dirty = dirty
    return { blocker: { status: "idle" }, release: vi.fn() }
  },
}))

afterEach(unmount)

it("arms the leave guard while the product dialog is open", async () => {
  const po = {
    id: 3,
    quotationId: 5,
    quotationNo: "Q-00005/GNS/I/2027",
    companyClientId: 1,
    status: "PENDING",
    discountPct: "0",
    ppnEnabled: true,
    shippingPpn: true,
    rowVersion: 1,
  } as PurchaseOrderRow
  vi.mocked(unitsApi.list).mockResolvedValue([])
  vi.mocked(poApi.getByQuotation).mockResolvedValue(po)
  vi.mocked(poApi.listItems).mockResolvedValue([])
  const qc = testQueryClient()
  qc.setQueryData(queryKeys.auth.me(), { id: 1, role: "superadmin", name: "A" })
  await mount(
    <QueryClientProvider client={qc}>
      <PurchaseOrderEdit po={po} />
    </QueryClientProvider>,
  )
  await settle(50)
  expect(guard.dirty).toBe(false)
  await click(button("Tambah Produk"))
  expect(guard.dirty).toBe(true)
})
