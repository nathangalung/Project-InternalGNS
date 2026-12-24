import { afterEach, describe, expect, it, vi } from "vitest"
import { mount, unmount } from "@/test/dom"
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
vi.mock("@/hooks/useNavTrail", () => ({ useNavTrail: () => ({ previous: { label: "Katalog" } }) }))
vi.mock("@/features/items/hooks", () => ({
  useItemVendors: () => ({ data: vendors, isLoading: false, error: null }),
  useUpdateItem: () => ({ isPending: false }),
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

describe("ProductDetail vendor rows", () => {
  it("marks only the expired harga beli", async () => {
    await mount(<ProductDetail product={product} />)
    const rows = [...document.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "")
    expect(rows[0]).toContain("Harga lewat 6 bulan")
    expect(rows[1]).not.toContain("Harga lewat 6 bulan")
  })
})
