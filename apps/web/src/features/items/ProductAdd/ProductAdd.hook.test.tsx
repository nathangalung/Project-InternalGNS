import { QueryClientProvider } from "@tanstack/react-query"
import { act } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as itemsApi from "@/features/items/api"
import * as unitsApi from "@/features/units/api"
import { ApiError } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"
import { button, byRole, click, mount, settle, type, unmount } from "@/test/dom"
import { problem } from "@/test/problem"
import { throwingQueryClient } from "@/test/query"
import type {
  ItemImpaHolder,
  ItemImpaTakenProblem,
  ItemRow,
  ItemVendorRow,
  MatchRowsResponse,
} from "@/types/api"
import ProductAdd from "."
import type { ProductAddInitialLine } from "./productAddForm"

vi.mock("@/features/items/api")
vi.mock("@/features/vendors/api")
vi.mock("@/features/units/api")

const items = vi.mocked(itemsApi)

const STAMP = {
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  kind: "goods",
}
const ACTIVE: ItemRow = { id: 1, name: "Baut Baja", impaCode: "330212", isActive: true, ...STAMP }
const RETIRED: ItemRow = { id: 2, name: "Ampelas Lama", isActive: false, ...STAMP }

function field(label: string): HTMLInputElement {
  const lbl = [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))
  const el = document.getElementById(lbl?.htmlFor ?? "")
  if (!(el instanceof HTMLInputElement)) throw new Error(`no field ${label}`)
  return el
}

// Field whose label is exactly this.
function exactField(label: string): HTMLInputElement {
  const lbl = [...document.querySelectorAll("label")].find((l) => l.textContent?.trim() === label)
  const el = document.getElementById(lbl?.htmlFor ?? "")
  if (!(el instanceof HTMLInputElement)) throw new Error(`no field ${label}`)
  return el
}

async function open() {
  await mount(
    <QueryClientProvider client={throwingQueryClient()}>
      <ProductAdd open onOpenChange={vi.fn()} onSuccess={vi.fn()} />
    </QueryClientProvider>,
  )
  await settle()
}

async function focusProduct() {
  const input = field("Nama Produk Offer")
  input.focus()
  input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
  await settle()
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(unitsApi.list).mockResolvedValue([])
  // Server filters like the real list.
  items.list.mockImplementation(async (params = {}) => {
    const rows = params.isActive ? [ACTIVE] : [ACTIVE, RETIRED]
    return { rows, total: rows.length }
  })
})
afterEach(unmount)

describe("ProductAdd closed", () => {
  // Closed dialog holds no queries.
  it("loads nothing while closed", async () => {
    await mount(
      <QueryClientProvider client={throwingQueryClient()}>
        <ProductAdd open={false} onOpenChange={vi.fn()} onSuccess={vi.fn()} />
      </QueryClientProvider>,
    )
    await settle()
    expect(items.list).not.toHaveBeenCalled()
    expect(vi.mocked(unitsApi.list)).not.toHaveBeenCalled()
    expect(byRole("dialog")).toHaveLength(0)
  })
})

describe("ProductAdd catalog", () => {
  it("never offers a deactivated product for a new line", async () => {
    await open()
    await focusProduct()
    const offered = byRole("option").map((o) => o.textContent)
    expect(offered).toContain("330212Baut Baja")
    expect(offered.some((o) => o?.includes("Ampelas Lama"))).toBe(false)
  })

  it("shows a failed catalog beside the field and keeps the dialog", async () => {
    items.list.mockRejectedValue(new ApiError(502, null, ""))
    await open()
    await focusProduct()
    expect(document.body.textContent).toContain("Gagal memuat katalog produk.")
    expect(byRole("dialog")).toHaveLength(1)
  })
})

describe("ProductAdd saved line", () => {
  const line: ProductAddInitialLine = {
    impaCode: "330212",
    name: "Baut Baja",
    qty: 2,
    unit: "PCS",
    vendor: "PT Tali Jaya",
    costPrice: 1000,
    sellingPrice: 1500,
    itemId: 1,
    vendorId: 4,
    vendorProductId: 7,
  }
  const link: ItemVendorRow = {
    vendorProductId: 7,
    priceExpired: false,
    vendorId: 4,
    vendorName: "PT Tali Jaya",
    costPrice: "1000.00",
  }

  type Opts = { storeLinks?: boolean; purchaseOnly?: boolean; pricing?: boolean; po?: boolean }

  async function openLine(initialLine: ProductAddInitialLine, opts: Opts = {}) {
    const onSuccess = vi.fn()
    items.priceHistory.mockResolvedValue([])
    await mount(
      <QueryClientProvider client={throwingQueryClient()}>
        <ProductAdd
          open
          onOpenChange={vi.fn()}
          onSuccess={onSuccess}
          initialLine={initialLine}
          storeLinks={opts.storeLinks}
          purchaseOnly={opts.purchaseOnly}
          pricing={opts.pricing}
          docKind={opts.po ? "po" : "quotation"}
          allowIncomplete={!opts.po}
        />
      </QueryClientProvider>,
    )
    await settle()
    return onSuccess
  }

  // Save, confirming prices.
  async function save(): Promise<void> {
    await click(button("Simpan Perubahan"))
    if ([...document.querySelectorAll("button")].some((b) => b.textContent === "Ya, Ubah")) {
      await click(button("Ya, Ubah"))
    }
  }

  const saveButton = () => button("Simpan Perubahan") as HTMLButtonElement
  const hasLinkField = () =>
    [...document.querySelectorAll("label")].some((l) => l.textContent?.startsWith("Link Produk"))

  it("asks for a catalog offer before a vendor", async () => {
    items.listVendors.mockResolvedValue([])
    items.matchRows.mockResolvedValue({ rows: [] })
    // An imported request nothing matched.
    const request: ProductAddInitialLine = {
      impaCode: "",
      name: "",
      requestedName: "BEARING SKF 6221 C3",
      qty: 8,
      unit: "PCS",
      vendor: "",
      costPrice: null,
      sellingPrice: 0,
    }
    const onSuccess = await openLine(request)
    const vendor = field("Nama Vendor")
    expect(vendor.disabled).toBe(true)
    expect(vendor.placeholder).toBe("Pilih produk offer dulu")
    // A typed offer name is no pick.
    await type(field("Nama Produk Offer"), "BEARING SKF 6221 C3")
    expect(field("Nama Vendor").disabled).toBe(true)
    // The request alone still saves.
    expect(saveButton().disabled).toBe(false)
    await save()
    expect(onSuccess).toHaveBeenCalledWith(
      expect.not.objectContaining({ vendorId: expect.anything() }),
    )
  })

  describe("whose product differs in PCS", () => {
    beforeEach(() => {
      vi.mocked(unitsApi.list).mockResolvedValue(
        ["PCS", "BOX"].map((code, i) => ({
          id: i + 1,
          code,
          name: code,
          isActive: true,
          aliases: [],
        })),
      )
      items.listVendors.mockImplementation(async (id) => [
        id === 1 ? link : { ...link, vendorProductId: 70, costPrice: "100.00" },
      ])
      items.recommend.mockResolvedValue([
        { kind: "goods", itemId: 1, offerItemId: 2, productUnitCode: "BOX" },
      ])
    })
    afterEach(() => {
      items.recommend.mockReset()
      items.listVendors.mockReset()
    })

    // The server compares stored lines.
    it.each([
      ["keeps the vendor link of an unchanged PO line", { offeredItemId: 1, unitId: 1 }, 7],
      ["takes the PCS link once the unit changed", { offeredItemId: 1, unitId: 2 }, 70],
      ["takes the PCS link on a new PO line", undefined, 70],
    ])("%s", async (_name, source, vendorProductId) => {
      const onSuccess = await openLine({ ...line, source }, { po: true, purchaseOnly: true })
      await settle()
      await type(field("Harga Beli Satuan"), "900")
      await save()
      expect(onSuccess.mock.calls[0][0]).toMatchObject({ itemId: 1, vendorProductId })
    })
  })

  it("opens the vendor once the line has its offer", async () => {
    items.listVendors.mockResolvedValue([link])
    await openLine(line)
    const vendor = field("Nama Vendor")
    expect(vendor.disabled).toBe(false)
    expect(vendor.placeholder).toBe("Ketik atau pilih vendor")
  })

  it("carries a typed product link with the line", async () => {
    items.listVendors.mockResolvedValue([link])
    const onSuccess = await openLine(line, { storeLinks: true })
    await type(field("Link Produk"), " https://toko.example/baut ")
    await save()
    expect(onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ vendorId: 4, productUrl: "https://toko.example/baut" }),
    )
    expect(items.addVendor).not.toHaveBeenCalled()
  })

  it("shows the stored link and sends nothing when it is left alone", async () => {
    items.listVendors.mockResolvedValue([{ ...link, productUrl: "https://toko.example/lama" }])
    const onSuccess = await openLine(line, { storeLinks: true })
    expect(field("Link Produk").value).toBe("https://toko.example/lama")
    await save()
    expect(onSuccess.mock.calls[0][0].productUrl).toBeUndefined()
  })

  it("clears a stored link when the field is emptied", async () => {
    items.listVendors.mockResolvedValue([{ ...link, productUrl: "https://toko.example/lama" }])
    const onSuccess = await openLine(line, { storeLinks: true })
    await type(field("Link Produk"), "")
    await save()
    expect(onSuccess.mock.calls[0][0].productUrl).toBe("")
  })

  it("holds the save while the link is not a web address", async () => {
    items.listVendors.mockResolvedValue([link])
    await openLine(line, { storeLinks: true })
    await type(field("Link Produk"), "javascript:alert(1)")
    expect(saveButton().disabled).toBe(true)
  })

  // Save links vendor and sets its link.
  it("takes a link for a vendor the product is not linked to yet", async () => {
    items.listVendors.mockResolvedValue([])
    const onSuccess = await openLine(
      { ...line, itemId: 2, vendorProductId: undefined },
      { storeLinks: true },
    )
    await type(field("Link Produk"), "https://toko.example/baru")
    await save()
    expect(onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ vendorId: 4, productUrl: "https://toko.example/baru" }),
    )
  })

  it("asks no link of a role that may not write the catalog", async () => {
    items.listVendors.mockResolvedValue([link])
    const onSuccess = await openLine(line, { storeLinks: false })
    expect(hasLinkField()).toBe(false)
    await save()
    expect(onSuccess.mock.calls[0][0].productUrl).toBeUndefined()
  })

  it("refuses cost 0 but keeps a blank cost savable", async () => {
    items.listVendors.mockResolvedValue([link])
    const onSuccess = await openLine({ ...line, kind: "goods" })
    await type(field("Harga Beli Satuan"), "0")
    expect(document.body.textContent).toContain("Hanya Pengiriman yang boleh 0.")
    expect(saveButton().disabled).toBe(true)
    await type(field("Harga Beli Satuan"), "")
    expect(saveButton().disabled).toBe(false)
    expect(onSuccess).not.toHaveBeenCalled()
  })

  it("saves a delivery item at cost 0", async () => {
    items.listVendors.mockResolvedValue([link])
    const onSuccess = await openLine({ ...line, kind: "delivery", costPrice: 0 })
    expect(field("Harga Beli Satuan").value).toBe("0")
    await save()
    expect(onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ costPrice: "0", kind: "delivery" }),
    )
  })

  // The input reads Indonesian.
  it("saves typed prices as rupiah, not as decimals", async () => {
    items.listVendors.mockResolvedValue([link])
    const onSuccess = await openLine(line)
    await type(field("Harga Beli Satuan"), "200.000")
    await type(field("Harga Jual Satuan"), "250.000,50")
    await save()
    expect(onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ costPrice: "200000", sellingPrice: "250000.50" }),
    )
  })

  // Stored PO line may have no unit.
  it("lets a purchase-only role change the cost of a line with no unit", async () => {
    items.listVendors.mockResolvedValue([link])
    const onSuccess = await openLine(
      { ...line, unit: "" },
      { purchaseOnly: true, pricing: false, po: true },
    )
    const costInput = field("Harga Beli Satuan")
    expect(costInput.disabled).toBe(false)
    expect(field("Nama Vendor").disabled).toBe(false)
    await type(costInput, "1.200")
    await save()
    expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ costPrice: "1200" }))
  })

  it("drops the expired note when another vendor is picked", async () => {
    const stale: ItemVendorRow = {
      vendorProductId: 8,
      priceExpired: true,
      lastQuotedAt: "2026-01-05",
      vendorId: 5,
      vendorName: "PT Lama",
      costPrice: "900.00",
    }
    const unpriced: ItemVendorRow = {
      vendorProductId: 9,
      priceExpired: false,
      vendorId: 6,
      vendorName: "PT Baru",
      costPrice: "0.00",
    }
    items.listVendors.mockResolvedValue([link, stale, unpriced])
    await openLine(line)
    const pick = async (name: string) => {
      const input = field("Nama Vendor")
      input.focus()
      input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
      await type(input, name)
      const opt = byRole("option").find((o) => o.textContent?.startsWith(name))
      if (!opt) throw new Error(`no option ${name}`)
      await click(opt)
    }
    const note = () => document.body.textContent?.includes("sudah lewat 6 bulan. Isi harga baru.")
    await pick("PT Lama")
    expect(note()).toBe(true)
    await pick("PT Baru")
    expect(field("Harga Beli Satuan").value).toBe("")
    expect(note()).toBe(false)
  })
})

describe("ProductAdd taken IMPA code", () => {
  const holder: ItemImpaHolder = {
    id: 1,
    name: "BAUT BJ",
    impaCode: "330212",
    defaultUnitId: 5,
  }
  const RENAMED_TO = "Baut Baja M10"

  function takenBy(h: ItemImpaHolder): ApiError {
    const fields = { impaCode: "Kode IMPA ini sudah dipakai produk aktif lain." }
    const body: ItemImpaTakenProblem = {
      ...problem(422, { fields, code: "impa_taken" }),
      impaHolder: h,
    }
    return new ApiError(422, body, fields.impaCode)
  }

  // Tambah Produk Baru with the holder's code.
  async function createTaken(h: ItemImpaHolder, storeLinks: boolean) {
    items.create.mockRejectedValue(takenBy(h))
    items.recommend.mockResolvedValue([])
    items.listVendors.mockResolvedValue([])
    items.priceHistory.mockResolvedValue([])
    await mount(
      <QueryClientProvider client={throwingQueryClient()}>
        <ProductAdd open onOpenChange={vi.fn()} onSuccess={vi.fn()} storeLinks={storeLinks} />
      </QueryClientProvider>,
    )
    await settle()
    await focusProduct()
    await click(button("Tambah Produk Baru"))
    await type(exactField("Nama Produk *"), RENAMED_TO)
    await type(exactField("Kode IMPA"), h.impaCode)
    await click(button("Tambahkan"))
    await settle()
  }

  const offer = () => field("Nama Produk Offer").value
  const offerCode = () => field("Kode IMPA Offer").value
  const hasButton = (name: string) =>
    [...document.querySelectorAll("button")].some((b) => b.textContent === name)
  const renameLabel = `Ganti Nama Jadi “${RENAMED_TO}”`

  it("names the holder under the code", async () => {
    await createTaken(holder, true)
    expect(document.body.textContent).toContain("Kode IMPA ini sudah dipakai “BAUT BJ”.")
    expect(hasButton("Pakai Produk Ini")).toBe(true)
  })

  it("picks the holder as the offer, as a search pick does", async () => {
    await createTaken(holder, true)
    await click(button("Pakai Produk Ini"))
    await settle()
    expect(byRole("dialog").map((d) => d.querySelector("h2")?.textContent)).not.toContain(
      "Tambah Produk Baru",
    )
    expect([offerCode(), offer()]).toEqual(["330212", "BAUT BJ"])
    expect(items.recommend).toHaveBeenCalledWith([1], undefined, undefined)
    expect(items.rename).not.toHaveBeenCalled()
  })

  it("renames the holder to the typed name, then picks it", async () => {
    items.rename.mockResolvedValue({
      ...ACTIVE,
      name: RENAMED_TO,
      impaCode: "330212",
      defaultUnitId: 5,
    })
    await createTaken(holder, true)
    await click(button(renameLabel))
    await settle()
    expect(items.rename).toHaveBeenCalledWith(1, RENAMED_TO)
    expect([offerCode(), offer()]).toEqual(["330212", RENAMED_TO])
    expect(items.recommend).toHaveBeenCalledWith([1], undefined, undefined)
  })

  it("keeps the dialog with the reason when the rename fails", async () => {
    items.rename.mockRejectedValue(new TypeError("Failed to fetch"))
    await createTaken(holder, true)
    await click(button(renameLabel))
    await settle()
    expect(document.body.textContent).toContain("Gagal mengganti nama produk.")
    expect(hasButton("Pakai Produk Ini")).toBe(true)
  })

  // Filed documents keep their own name.
  it.each<[string, boolean, boolean]>([
    ["a catalog writer", true, true],
    ["a role that may not write the catalog", false, false],
  ])("offers the rename to %s", async (_name, storeLinks, rename) => {
    await createTaken(holder, storeLinks)
    expect(hasButton("Pakai Produk Ini")).toBe(true)
    expect(hasButton(renameLabel)).toBe(rename)
  })

  it("drops the holder once the code changes", async () => {
    await createTaken(holder, true)
    await type(exactField("Kode IMPA"), "330213")
    expect(hasButton("Pakai Produk Ini")).toBe(false)
  })
})

describe("ProductAdd unoffered request", () => {
  const request: ProductAddInitialLine = {
    impaCode: "",
    name: "",
    requestedImpa: "330299",
    requestedName: "BAUT BAJA\nM10",
    qty: 3,
    unit: "PCS",
    vendor: "",
    costPrice: 0,
    sellingPrice: 0,
  }
  const unmatched = {
    index: 0,
    requested: { name: "BAUT BAJA\nM10", impaCode: "330299", qty: 3, unit: "PCS" },
    confidence: 0,
    source: "NONE",
  }

  async function openRequest(initialLine: ProductAddInitialLine = request) {
    const onSuccess = vi.fn()
    items.priceHistory.mockResolvedValue([])
    await mount(
      <QueryClientProvider client={throwingQueryClient()}>
        <ProductAdd
          open
          onOpenChange={vi.fn()}
          onSuccess={onSuccess}
          initialLine={initialLine}
          clientId={42}
          allowIncomplete
        />
      </QueryClientProvider>,
    )
    await settle()
    await settle()
    return onSuccess
  }

  it("looks the request up on open and fills the recommended vendor", async () => {
    items.matchRows.mockResolvedValue({
      rows: [
        {
          ...unmatched,
          matched: { itemId: 1, itemName: "Baut Baja", impaCode: "330212" },
          source: "CATALOG_MATCH",
          confidence: 0.9,
        },
      ],
    })
    items.listVendors.mockResolvedValue([
      {
        vendorProductId: 7,
        vendorId: 4,
        vendorName: "PT Tali Jaya",
        costPrice: "1000.00",
        priceExpired: false,
      },
    ])
    items.recommend.mockResolvedValue([
      {
        kind: "goods",
        itemId: 1,
        offerItemId: 1,
        vendorProductId: 7,
        vendorId: 4,
        vendorName: "PT Tali Jaya",
        costPrice: "1000.00",
        sellingPrice: "1500.00",
      },
    ])
    const onSuccess = await openRequest()
    await settle()
    expect(items.matchRows).toHaveBeenCalledTimes(1)
    expect(items.matchRows.mock.calls[0][1]).toEqual({ clientId: 42 })
    expect(field("Nama Produk Offer").value).toBe("Baut Baja")
    expect(field("Nama Vendor").value).toBe("PT Tali Jaya")
    await click(button("Simpan Perubahan"))
    expect(onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: 1, vendorId: 4, vendorProductId: 7, costPrice: "1000" }),
    )
  })

  it("offers to create the product under the import's name when nothing matches", async () => {
    items.matchRows.mockResolvedValue({ rows: [{ ...unmatched, newName: "BAUT BAJA M10" }] })
    items.listVendors.mockResolvedValue([])
    items.recommend.mockResolvedValue([])
    items.create.mockResolvedValue({
      id: 9,
      name: "BAUT M10",
      impaCode: "330299",
      isActive: true,
      ...STAMP,
    })
    await openRequest({ ...request, newName: "BAUT M10" })
    expect(document.body.textContent).toContain("Produk request belum ada di katalog.")
    expect(items.create).not.toHaveBeenCalled()
    await click(button("Buat Produk Baru"))
    expect(exactField("Nama Produk *").value).toBe("BAUT M10")
    expect(exactField("Kode IMPA").value).toBe("330299")
    await click(button("Tambahkan"))
    await settle()
    expect(items.create.mock.calls[0][0]).toMatchObject({ name: "BAUT M10", impaCode: "330299" })
    expect(field("Nama Produk Offer").value).toBe("BAUT M10")
    expect(items.recommend).toHaveBeenCalledWith([9], 42, undefined)
    expect(document.body.textContent).not.toContain("Produk request belum ada di katalog.")
  })

  it("falls back to the match's name, then the request on a single line", async () => {
    items.matchRows.mockResolvedValue({ rows: [{ ...unmatched, newName: "BAUT BAJA M10 BARU" }] })
    await openRequest()
    await click(button("Buat Produk Baru"))
    expect(exactField("Nama Produk *").value).toBe("BAUT BAJA M10 BARU")
    await unmount()
    items.matchRows.mockResolvedValue({ rows: [unmatched] })
    await openRequest()
    await click(button("Buat Produk Baru"))
    expect(exactField("Nama Produk *").value).toBe("BAUT BAJA M10")
  })

  // A row matched late.
  async function lateMatch(): Promise<() => Promise<void>> {
    let answer: (v: MatchRowsResponse) => void = () => undefined
    items.matchRows.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    items.listVendors.mockResolvedValue([])
    items.recommend.mockResolvedValue([])
    await openRequest()
    return async () => {
      await act(async () =>
        answer({
          rows: [
            {
              ...unmatched,
              matched: { itemId: 8, itemName: "Cocok Otomatis" },
              source: "CATALOG_SIMILAR",
            },
          ],
        }),
      )
      await settle()
    }
  }

  it("keeps the product picked while the match still runs", async () => {
    const answer = await lateMatch()
    await focusProduct()
    await click(byRole("option")[0])
    await answer()
    expect(field("Nama Produk Offer").value).toBe("Baut Baja")
  })

  it("keeps the offer typed while the match still runs", async () => {
    items.searchItems.mockResolvedValue({ hits: [] } as never)
    const answer = await lateMatch()
    await type(field("Nama Produk Offer"), "Mur")
    await answer()
    expect(field("Nama Produk Offer").value).toBe("Mur")
  })

  it("fills the price as it is now, never the cached price", async () => {
    const rec = (costPrice: string) => ({ kind: "goods", itemId: 1, offerItemId: 1, costPrice })
    const qc = throwingQueryClient()
    qc.setQueryData([...queryKeys.items.detail(1), "recommendation", 0, 0], rec("1000.00"))
    items.priceHistory.mockResolvedValue([])
    items.recommend.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      return [rec("2500.00")]
    })
    await mount(
      <QueryClientProvider client={qc}>
        <ProductAdd open onOpenChange={vi.fn()} allowIncomplete />
      </QueryClientProvider>,
    )
    await settle()
    await focusProduct()
    await click(byRole("option")[0])
    await settle(100)
    expect(field("Harga Beli Satuan").value).toBe("2.500")
  })

  it("leaves a line with an offer alone", async () => {
    await openRequest({ ...request, itemId: 1, name: "Baut Baja" })
    expect(items.matchRows).not.toHaveBeenCalled()
  })
})
