import { afterEach, describe, expect, it, vi } from "vitest"
import { UNKNOWN_UNIT } from "@/features/units/match"
import { button, click, mount, type, unmount } from "@/test/dom"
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
const calls = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  units: undefined as { id: number; code: string; aliases: string[] }[] | undefined,
  sameName: [] as object[],
  dirty: false,
}))
vi.mock("@/features/units/hooks", () => ({ useUnits: () => ({ data: calls.units }) }))
vi.mock("@/features/items/api", () => ({ get: calls.get }))
vi.mock("@/hooks/useUnsavedGuard", () => ({
  useUnsavedGuard: (dirty: boolean) => {
    calls.dirty = dirty
    return { blocker: { status: "idle" }, release: () => {} }
  },
}))
vi.mock("@/hooks/useNavTrail", () => ({ useNavTrail: () => ({ previous: { label: "Katalog" } }) }))
vi.mock("@/features/items/hooks", () => ({
  useItems: () => ({ data: { rows: calls.sameName, total: calls.sameName.length } }),
  useItemVendors: () => ({ data: vendors, isLoading: false, error: null }),
  useUpdateItem: () => ({ isPending: false, mutateAsync: calls.save }),
}))
vi.mock("@/components/shared/NavTrail", () => ({ default: () => null }))
vi.mock("@/components/shared/EntityLink", () => ({
  default: ({ children }: { children: string }) => <span>{children}</span>,
}))
vi.mock("@/features/items/ProductPhoto", () => ({
  default: () => null,
  AddPhotoButton: () => null,
}))
vi.mock("@/features/items/ProductGallery", () => ({ default: () => null }))
vi.mock("@/features/items/ProductQuotations", () => ({ default: () => null }))
vi.mock("@/features/items/AddVendorToItemModal", () => ({ default: () => null }))

const product: ItemRow = {
  id: 9,
  name: "Tali",
  kind: "goods",
  isActive: true,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
}

const unitField = () => document.querySelector("[role=combobox]") as HTMLInputElement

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

describe("ProductDetail units", () => {
  it("keeps the stored unit while the unit list loads", async () => {
    const stored = { ...product, defaultUnitId: 19 }
    calls.get.mockResolvedValue(stored)
    calls.save.mockResolvedValue(stored)
    await mount(<ProductDetail product={stored} />)
    await type(document.querySelector("input[type=text]") as HTMLInputElement, "Tali Besar")
    await click(button("Simpan Perubahan"))
    expect(calls.save).toHaveBeenLastCalledWith({
      id: 9,
      input: expect.objectContaining({ name: "Tali Besar", defaultUnitId: 19 }),
    })
  })

  it("refuses an unknown unit, then saves the typed unit over another user's", async () => {
    calls.units = [
      { id: 1, code: "DOZ", aliases: [] },
      { id: 2, code: "BOX", aliases: [] },
      { id: 3, code: "PCS", aliases: [] },
    ]
    const stored = { ...product, defaultUnitId: 1 }
    calls.get.mockResolvedValue({ ...stored, defaultUnitId: 3 })
    calls.save.mockReset().mockResolvedValue({ ...stored, defaultUnitId: 2 })
    await mount(<ProductDetail product={stored} />)
    await type(document.querySelector("input[type=text]") as HTMLInputElement, "Tali Besar")
    await type(unitField(), "KOTAKAN")
    await click(button("Simpan Perubahan"))
    expect(document.body.textContent).toContain(UNKNOWN_UNIT)
    expect(calls.save).not.toHaveBeenCalled()
    await type(unitField(), "box")
    await click(button("Simpan Perubahan"))
    expect(calls.save.mock.calls[0][0].input.defaultUnitId).toBe(2)
  })

  it("a unit typed but not picked counts as typed input", async () => {
    calls.units = [{ id: 1, code: "DOZ", aliases: [] }]
    await mount(<ProductDetail product={product} />)
    expect(calls.dirty).toBe(false)
    await type(unitField(), "LUS")
    expect(calls.dirty).toBe(true)
  })

  it("names the other units that share the name", async () => {
    calls.units = [
      { id: 1, code: "DOZ", aliases: [] },
      { id: 2, code: "BOX", aliases: [] },
    ]
    const stored = { ...product, defaultUnitId: 1 }
    calls.sameName = [
      stored,
      { ...product, id: 10, name: "TALI", defaultUnitId: 2 },
      { ...product, id: 11, name: "Tali Besar", defaultUnitId: 2 },
    ]
    await mount(<ProductDetail product={stored} />)
    expect(document.body.textContent).toContain("Nama ini juga dipakai di satuan BOX.")
    expect(document.body.textContent).not.toContain("ubah juga")
  })
})

describe("ProductDetail vendor rows", () => {
  it("marks only the expired cost", async () => {
    await mount(<ProductDetail product={product} />)
    const rows = [...document.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "")
    expect(rows[0]).toContain("Harga lewat 6 bulan")
    expect(rows[1]).not.toContain("Harga lewat 6 bulan")
  })
})
