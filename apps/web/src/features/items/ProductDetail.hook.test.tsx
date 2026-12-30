import { afterEach, describe, expect, it, vi } from "vitest"
import { click, mount, type, unmount } from "@/test/dom"
import type { ItemRow, ItemVendorRow } from "@/types/api"
import ProductDetail from "./ProductDetail"

const vendors: ItemVendorRow[] = [
  {
    vendorProductId: 1,
    vendorId: 1,
    vendorName: "Vendor Lama",
    costPrice: "1000",
    priceExpired: true,
  },
  {
    vendorProductId: 2,
    vendorId: 2,
    vendorName: "Vendor Baru",
    costPrice: "2000",
    priceExpired: false,
  },
]

vi.mock("@/features/auth/hooks", () => ({ useMe: () => ({ data: { role: "operational" } }) }))
vi.mock("@/features/units/hooks", () => ({ useUnits: () => ({ data: [] }) }))
const calls = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }))
vi.mock("@/features/items/api", () => ({ get: calls.get }))
vi.mock("@/hooks/useUnsavedGuard", () => ({
  useUnsavedGuard: () => ({ blocker: { status: "idle" }, release: () => {} }),
}))
vi.mock("@/hooks/useNavTrail", () => ({ useNavTrail: () => ({ previous: { label: "Katalog" } }) }))
vi.mock("@/features/items/hooks", () => ({
  useItemVendors: () => ({ data: vendors, isLoading: false, error: null }),
  useUpdateItem: () => ({ isPending: false, mutateAsync: calls.save }),
}))
vi.mock("@/components/shared/NavTrail", () => ({ default: () => null }))
vi.mock("@/components/shared/EntityLink", () => ({
  default: ({ children }: { children: string }) => <span>{children}</span>,
}))
vi.mock("@/features/items/ProductPhoto", () => ({ default: () => null }))
vi.mock("@/features/items/ProductGallery", () => ({ default: () => null }))
vi.mock("@/features/items/ProductQuotations", () => ({ default: () => null }))
vi.mock("@/features/items/AddVendorToItemModal", () => ({ default: () => null }))
vi.mock("@/features/units/UnitCombobox", () => ({ default: () => null }))

const product: ItemRow = {
  id: 9,
  name: "Tali",
  kind: "goods",
  isActive: true,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
}

afterEach(unmount)

describe("ProductDetail save", () => {
  it("keeps what another user saved meanwhile", async () => {
    calls.get.mockResolvedValue({ ...product, description: "Baru dari orang lain" })
    calls.save.mockResolvedValue({ ...product, name: "Tali Besar" })
    await mount(<ProductDetail product={product} />)
    const name = document.querySelector<HTMLInputElement>("input[type=text]")
    if (!name) throw new Error("no name field")
    await type(name, "Tali Besar")
    const save = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith("Simpan"),
    )
    if (!save) throw new Error("no save button")
    await click(save)
    expect(calls.save).toHaveBeenCalledWith({
      id: 9,
      input: expect.objectContaining({ name: "Tali Besar", description: "Baru dari orang lain" }),
    })
  })
})

describe("ProductDetail vendor rows", () => {
  it("marks only the expired harga beli", async () => {
    await mount(<ProductDetail product={product} />)
    const rows = [...document.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "")
    expect(rows[0]).toContain("Harga lewat 6 bulan")
    expect(rows[1]).not.toContain("Harga lewat 6 bulan")
  })
})
