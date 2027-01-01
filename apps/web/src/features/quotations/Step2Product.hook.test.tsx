import { act, useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import * as itemsApi from "@/features/items/api"
import { unitIndex } from "@/features/units/match"
import { formatRupiah } from "@/lib/format"
import { button, byRole, click, mount, settle, type, unmount } from "@/test/dom"
import type { MatchRowsResponse } from "@/types/api"
import * as quotationsApi from "./api"
import { PO_QTY_ERROR, QTY_ERROR } from "./lines"
import Step2Product from "./Step2Product"
import { nextLineId, type ProductItem } from "./wizard"

vi.mock("@/features/items/api")
vi.mock("./api")

const line = (qty: number): ProductItem => ({
  id: 1,
  itemId: 5,
  vendorId: 7,
  name: "Rope",
  impaCode: "123456",
  requestedName: "Rope",
  requestedImpa: "123456",
  vendor: "PT Laut",
  qty,
  unit: "PCS",
  costPrice: 60,
  sellingPrice: 100,
})

const base = {
  deleteProduct: vi.fn(),
  setEditingProduct: vi.fn(),
  setShowProductAdd: vi.fn(),
  prodPageSize: 5,
  setProdPageSize: vi.fn(),
  prodPage: 1,
  setProdPage: vi.fn(),
  setShowDiscountModal: vi.fn(),
  discountPct: 0,
  formatRp: formatRupiah,
  summaryTotalCost: 0,
  summaryTotal: 0,
  discounts: [],
  summarySubTotal: 0,
  summaryDpp: 0,
  summaryPpn: 0,
  summaryProfit: 0,
  summaryGrandTotal: 0,
  onImportProducts: vi.fn(),
  unitByText: unitIndex([{ id: 1, code: "PCS", isActive: true, aliases: [] }]),
}

function alerts(): string[] {
  return byRole("alert").map((el) => el.textContent ?? "")
}

afterEach(unmount)

describe("Step2Product qty", () => {
  it("flags a qty 0 quotation line", async () => {
    await mount(<Step2Product {...base} products={[line(0)]} />)
    expect(alerts()).toEqual([`${QTY_ERROR} Ubah Produk`])
  })

  // PO lines may stay at qty 0.
  it("keeps a qty 0 PO line quiet", async () => {
    await mount(<Step2Product {...base} products={[line(0)]} allowQty0 />)
    expect(alerts()).toEqual([])
  })

  it("opens the flagged line from its alert", async () => {
    const editProduct = vi.fn()
    const flagged = line(0)
    await mount(<Step2Product {...base} products={[flagged]} editProduct={editProduct} />)
    await click(button("Ubah Produk"))
    expect(editProduct).toHaveBeenCalledWith(flagged)
  })

  it("names an unknown unit and opens its line", async () => {
    const editProduct = vi.fn()
    const flagged = { ...line(1), unit: "drum" }
    await mount(<Step2Product {...base} products={[flagged]} editProduct={editProduct} />)
    expect(alerts()).toEqual(['Satuan "drum" tidak dikenal. Ubah Produk'])
    await click(button("Ubah Produk"))
    expect(editProduct).toHaveBeenCalledWith(flagged)
  })

  it("still flags a negative PO line", async () => {
    await mount(<Step2Product {...base} products={[line(-1)]} allowQty0 />)
    expect(alerts()).toEqual([`${PO_QTY_ERROR} Ubah Produk`])
  })
})

// Rincian Biaya row labels.
function costLabels(): string[] {
  const title = [...document.querySelectorAll("h2")].find((h) => h.textContent === "Rincian Biaya")
  const rows = title?.parentElement?.querySelectorAll("dt") ?? []
  return [...rows].map((dt) => dt.firstChild?.textContent ?? "")
}

describe("Step2Product cost rows", () => {
  // The rows the quotation PDF prints.
  it("shows the PDF summary rows", async () => {
    await mount(
      <Step2Product
        {...base}
        products={[line(2)]}
        discountPct={5}
        discounts={[{ label: "Diskon Produk 5%", amount: 10 }]}
        summaryTotal={200}
        summarySubTotal={190}
        summaryGrandTotal={212.8}
      />,
    )
    expect(costLabels()).toEqual([
      "Total",
      "Diskon Produk 5%",
      "Sub Total",
      "DPP Nilai Lain",
      "PPN 12%",
      "Grand Total",
      "Total Harga Beli",
      "Total Estimasi Profit",
    ])
    expect(document.body.textContent).toContain("Rp212,80")
  })

  it("drops the discount row at 0 and the tax rows without PPN", async () => {
    await mount(<Step2Product {...base} products={[line(2)]} withPPN={false} />)
    expect(costLabels()).toEqual([
      "Total",
      "Sub Total",
      "PPN",
      "Grand Total",
      "Total Harga Beli",
      "Total Estimasi Profit",
    ])
    expect(document.body.textContent).toContain("Tanpa PPN")
  })
})

describe("Step2Product line check", () => {
  const box = (n: number) =>
    document.querySelector(`input[aria-label="Sudah Dicek produk ${n}"]`) as HTMLInputElement | null

  it("shows the switch and its badge on a quotation line", async () => {
    const toggleChecked = vi.fn()
    await mount(
      <Step2Product
        {...base}
        products={[
          { ...line(1), checked: false },
          { ...line(1), id: 2 },
        ]}
        toggleChecked={toggleChecked}
      />,
    )
    expect(box(1)?.checked).toBe(false)
    expect(box(2)?.checked).toBe(true)
    expect(document.body.textContent).toContain("Belum dicek")
    await click(box(1) as HTMLInputElement)
    expect(toggleChecked).toHaveBeenCalledWith(1)
  })

  it("leaves it off a PO line", async () => {
    await mount(<Step2Product {...base} products={[{ ...line(1), checked: false }]} />)
    expect(box(1)).toBeNull()
    expect(document.body.textContent).not.toContain("Belum dicek")
  })
})

describe("Step2Product RFQ import", () => {
  it("never shares an id with a line added meanwhile", async () => {
    let lines: ProductItem[] = []
    let add: () => void = () => undefined
    function Page() {
      const [products, setProducts] = useState<ProductItem[]>([])
      lines = products
      add = () => setProducts((p) => [...p, { ...line(1), id: nextLineId(p) }])
      return (
        <Step2Product
          {...base}
          products={products}
          onImportProducts={(added) => setProducts((p) => [...p, ...added])}
        />
      )
    }
    const row = { impaCode: "", name: "Tali tambat", qty: 3, unit: "PCS" }
    let answer: (v: MatchRowsResponse) => void = () => undefined
    vi.mocked(quotationsApi.parseRfq).mockResolvedValue([row])
    vi.mocked(itemsApi.matchRows).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await mount(<Page />)
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    if (!input) throw new Error("no file input")
    Object.defineProperty(input, "files", { value: [new File(["x"], "rfq.csv")] })
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })))
    await settle()
    await act(async () => add())
    await act(async () =>
      answer({ rows: [{ index: 0, requested: row, source: "NONE", confidence: 0 }] }),
    )
    await settle()
    expect(lines.map((p) => p.requestedName)).toEqual(["Rope", "Tali tambat"])
    expect(new Set(lines.map((p) => p.id)).size).toBe(2)
  })
})

describe("Step2Product order, note and authors", () => {
  const lines = [1, 2, 3].map((id) => ({ ...line(1), id, name: `Barang ${id}` }))

  it("inserts, moves and shows who touched the line", async () => {
    const insertProduct = vi.fn()
    const moveProduct = vi.fn()
    const setProdPage = vi.fn()
    lines[1] = {
      ...lines[1],
      internalNote: "Cek ukuran",
      createdBy: { name: "Budi Santoso", at: "2026-12-30T03:00:00Z" },
    }
    await mount(
      <Step2Product
        {...base}
        prodPageSize={2}
        products={lines}
        insertProduct={insertProduct}
        moveProduct={moveProduct}
        setProdPage={setProdPage}
      />,
    )
    expect(document.body.textContent).toContain("Note Internal: Cek ukuran")
    expect(document.body.textContent).toContain("Dimasukkan Budi Santoso, ")
    await click(button("Sisipkan produk di atas produk 2"))
    expect(insertProduct).toHaveBeenCalledWith(2)
    await click(button("Pindah produk 1 ke nomor lain"))
    const input = document.querySelector<HTMLInputElement>('input[type="number"]')
    if (!input) throw new Error("no number input")
    await type(input, "3")
    await click(button("Pindahkan"))
    expect(moveProduct).toHaveBeenCalledWith(1, 3)
    // Follows the line's new page.
    expect(setProdPage).toHaveBeenCalledWith(2)
    expect(document.querySelectorAll('[aria-label="Halaman berikutnya"]')).toHaveLength(1)
  })
})
