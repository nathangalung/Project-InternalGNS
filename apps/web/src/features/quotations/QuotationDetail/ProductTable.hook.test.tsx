import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ProductRow } from "@/features/quotations/types"
import { click, mount, unmount } from "@/test/dom"
import ProductTable from "./ProductTable"

vi.mock("@/components/shared/EntityLink", () => ({
  default: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))

const row = (over: Partial<ProductRow>): ProductRow => ({
  impaCode: "",
  name: "Tali",
  qty: 1,
  unit: "PCS",
  unitPrice: 0,
  unitProfit: 0,
  ...over,
})

const linked = row({ itemId: 9, lineId: 1, vendor: "PT Tali Jaya", vendorId: 4 })
const stored = row({
  itemId: 9,
  lineId: 2,
  name: "Baut",
  vendor: "PT Tali Jaya",
  vendorId: 4,
  productUrl: "https://toko.example/baut",
})
const noVendor = row({ itemId: 9, lineId: 3, name: "Jangkar" })

const actions = () =>
  [...document.querySelectorAll("button")]
    .map((b) => b.textContent ?? "")
    .filter((t) => t.endsWith("Link Produk"))

afterEach(unmount)

describe("ProductTable product link action", () => {
  it("adds or changes the link of each line with a vendor", async () => {
    const onEditStoreLink = vi.fn()
    await mount(
      <ProductTable
        products={[linked, stored, noVendor]}
        showVendor
        showRequest={false}
        onEditStoreLink={onEditStoreLink}
      />,
    )
    expect(actions()).toEqual(["Tambah Link Produk", "Ubah Link Produk"])
    const add = [...document.querySelectorAll("button")].find(
      (b) => b.textContent === "Tambah Link Produk",
    )
    if (!add) throw new Error("no action")
    await click(add)
    expect(onEditStoreLink).toHaveBeenCalledWith(linked)
  })

  it("only shows the link to a role that may not change it", async () => {
    await mount(<ProductTable products={[linked, stored]} showVendor showRequest={false} />)
    expect(actions()).toEqual([])
    expect(document.querySelector('a[href="https://toko.example/baut"]')).not.toBeNull()
  })

  it("shows the vendor's store apart from the product link", async () => {
    await mount(
      <ProductTable
        products={[{ ...stored, vendorStoreUrl: "https://shop.example" }]}
        showVendor
        showRequest={false}
      />,
    )
    const labels = [...document.querySelectorAll("a")].map((a) => a.getAttribute("aria-label"))
    expect(labels).toEqual([
      "Buka toko shop.example di tab baru",
      "Buka produk di toko.example di tab baru",
    ])
    expect(document.body.textContent).toContain("Link Toko")
    expect(document.body.textContent).toContain("Link Produk")
  })

  it("offers nothing on a line whose product left the catalog", async () => {
    await mount(
      <ProductTable
        products={[{ ...linked, itemId: undefined }]}
        showVendor
        showRequest={false}
        onEditStoreLink={vi.fn()}
      />,
    )
    expect(actions()).toEqual([])
  })
})

describe("ProductTable unchecked lines", () => {
  it("marks only the unchecked line", async () => {
    await mount(
      <ProductTable products={[row({ lineId: 1 }), row({ lineId: 2, unchecked: true })]} />,
    )
    const rows = [...document.querySelectorAll("tbody tr")].map((r) =>
      (r.textContent ?? "").includes("Belum dicek"),
    )
    expect(rows).toEqual([false, true])
  })
})

describe("ProductTable pages above and below", () => {
  const many = Array.from({ length: 6 }, (_, i) => row({ lineId: i + 1, name: `Baut ${i + 1}` }))
  const top = () => document.querySelector("nav")
  const currents = () =>
    [...document.querySelectorAll('[aria-current="page"]')].map((b) => b.textContent)

  it("turns the page from the top, both pagers agreeing", async () => {
    await mount(<ProductTable products={many} topPager />)
    expect(currents()).toEqual(["1", "1"])
    const next = top()?.querySelector<HTMLButtonElement>('[aria-label="Halaman berikutnya"]')
    if (!next) throw new Error("no top pager")
    await click(next)
    expect(currents()).toEqual(["2", "2"])
    expect(document.querySelectorAll("tbody tr")).toHaveLength(1)
    expect(document.body.textContent).toContain("Baut 6")
  })

  it("has no top pager for 5 products or unasked", async () => {
    await mount(<ProductTable products={many.slice(0, 5)} topPager />)
    expect(top()).toBeNull()
    await unmount()
    await mount(<ProductTable products={many} />)
    expect(top()).toBeNull()
    expect(currents()).toEqual(["1"])
  })
})
