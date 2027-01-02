import type { Page } from "@playwright/test"
import type { PoCoverage, PurchaseNeedRow, PurchaseRow } from "../src/types/generated"
import { wibDay } from "./support/invoices"
import { receiptFile, receivePurchase } from "./support/purchasing"
import { api, type SalesSeed, type SeedItem, type SeedVendor } from "./support/sales"
import { expect, test } from "./support/seed"

// Cancel purchases before cleanup.

const made: number[] = []

test.afterEach(async () => {
  for (const id of made.splice(0)) {
    const p = await api<PurchaseRow>("GET", `/purchases/${id}`).catch(() => null)
    if (!p || p.status === "cancelled") continue
    await api(
      "PATCH",
      `/purchases/${id}/status`,
      { to: "cancelled", reason: "Pembersihan data e2e" },
      { "If-Match": String(p.rowVersion) },
    ).catch(() => {})
  }
})

// Picks a nota status from its menu.
async function movePurchase(page: Page, no: string | undefined, label: string) {
  await page.getByRole("button", { name: new RegExp(`^Status ${no} `) }).click()
  await page.getByRole("menuitem", { name: `Ubah ke ${label}` }).click()
}

// PO with a single line.
async function orderWithNeed(seed: SalesSeed) {
  const client = await seed.client()
  const vendor = await seed.vendor()
  const item = await seed.item({ vendor, cost: 10_000 })
  const q = await seed.quotation({ client, lines: [{ item, qty: 10, price: 15_000 }] })
  const po = await seed.accept(q.id)
  const needs = await api<PurchaseNeedRow[]>("GET", `/purchases/needs?poId=${po.id}`)
  return { client, vendor, item, po, need: needs[0] }
}

// Purchase made through the API.
async function apiPurchase(
  seed: SalesSeed,
  vendor: SeedVendor,
  item: SeedItem,
  opts: { qty?: number; poItemId?: number; receive?: boolean; late?: boolean } = {},
): Promise<PurchaseRow> {
  const units = await api<{ id: number; code: string }[]>("GET", "/units")
  const pcs = units.find((u) => u.code === "PCS")?.id
  const p = await api<PurchaseRow>("POST", "/purchases", {
    vendorId: vendor.id,
    purchaseDate: wibDay(opts.late ? -5 : 0),
    expectedDate: opts.late ? wibDay(-1) : undefined,
    receiptNo: `${seed.prefix}-NOTA-${made.length + 1}`,
    shippingCost: "0",
    lines: [
      {
        itemId: item.id,
        unitId: pcs,
        qty: String(opts.qty ?? 5),
        unitPrice: "10000",
        poItemId: opts.poItemId,
      },
    ],
  })
  made.push(p.id)
  return opts.receive ? receivePurchase(p.id) : p
}

// Picks a search hit.
async function pick(page: Page, label: RegExp | string, query: string) {
  await page.getByRole("combobox", { name: label }).fill(query)
  await page
    .getByRole("option", { name: new RegExp(query) })
    .first()
    .click()
}

// Fills the receive dialog.
async function receiveWithFile(page: Page) {
  const dialog = page.getByRole("dialog", { name: /^Terima Barang PB-/ })
  await dialog.getByLabel(/^Berkas Nota/).setInputFiles(receiptFile)
  await dialog.getByRole("button", { name: "Terima Barang" }).click()
}

// Tracks the opened purchase.
async function track(page: Page): Promise<number> {
  await page.waitForURL(/\/purchases\/\d+$/)
  const id = Number(new URL(page.url()).pathname.split("/").pop())
  made.push(id)
  return id
}

test.describe("as the operational head", () => {
  test.use({ session: "operational" })

  test("a purchase made from the needs page is received", async ({ page, seed }) => {
    const { vendor, item, po } = await orderWithNeed(seed)
    await page.goto(`/purchase-needs?po=${po.id}`)
    await expect(page.getByRole("heading", { name: "Tambah Pembelian" })).toBeVisible()
    const row = page.getByRole("row").filter({ hasText: item.name })
    await expect(row).toContainText("10 PCS")
    await expect(row).toContainText(`No. 1, `)
    await page.getByRole("button", { name: `Buat nota ${vendor.name}` }).click()
    await page.getByRole("link", { name: "Isi Nota Lengkap" }).click()

    await expect(page.getByRole("heading", { name: "Nota Pembelian Baru" })).toBeVisible()
    await expect(page.getByRole("combobox", { name: "Produk baris 1" })).toHaveValue(item.name)
    await expect(page.getByLabel("Jumlah baris 1")).toHaveValue("10")
    await expect(page.getByLabel("Untuk baris 1")).toContainText(po.poNumber ?? "")
    // Recommended vendor and price prefilled.
    await expect(page.getByRole("combobox", { name: /^Vendor/ })).toHaveValue(vendor.name)
    await expect(page.getByLabel("Harga satuan baris 1")).toHaveValue("10.000")
    await page.getByLabel("No. Nota").fill(`${seed.prefix}-NOTA-A`)
    await page.getByLabel("Ongkir", { exact: true }).fill("20.000")
    // Live landed cost preview.
    await expect(page.getByRole("row").filter({ hasText: "Rp12.000" })).toHaveCount(1)
    await page.getByLabel("Berkas Nota").setInputFiles(receiptFile)
    await page.getByRole("button", { name: "Simpan dan Terima Barang" }).click()

    await track(page)
    await expect(page.getByRole("heading", { name: /^Pembelian PB-/ })).toBeVisible()
    await expect(page.getByText("Diterima", { exact: true }).first()).toBeVisible()
    await expect(page.getByRole("row").filter({ hasText: item.name })).toContainText("Rp12.000")

    await page.goto(`/purchase-needs?po=${po.id}`)
    await expect(page.getByText("Semua barang PO ini sudah terpenuhi atau dipesan.")).toBeVisible()
  })

  test("a purchase made from the popup is completed on receipt", async ({ page, seed }) => {
    const { vendor, item, po, need } = await orderWithNeed(seed)
    await page.goto("/purchases")
    await page.getByRole("link", { name: "Tambah Pembelian" }).click()
    await page
      .getByRole("textbox")
      .first()
      .fill(po.poNumber ?? "")
    await page.getByRole("button", { name: `Buat nota ${vendor.name}` }).click()
    const dialog = page.getByRole("dialog", { name: `Buat Nota ${vendor.name}?` })
    await expect(dialog).toContainText(`${item.name}, 10 PCS x Rp10.000`)
    await expect(dialog).toContainText("Rp100.000")

    // Someone else orders it meanwhile.
    const other = await apiPurchase(seed, vendor, item, { qty: 10, poItemId: need.poItemId })
    await dialog.getByRole("button", { name: "Buat Nota" }).click()
    await expect(dialog.getByRole("alert")).toContainText("Kebutuhan barang ini baru berubah")
    await dialog.getByRole("button", { name: "Buat Nota" }).click()
    await expect(page.getByText(/^Nota PB-.* dibuat\.$/)).toBeVisible()
    await expect(page).toHaveURL(/\/purchase-needs/)

    const purchases = (await api<PoCoverage>("GET", `/purchases/by-po/${po.id}`)).purchases
    const purchase = purchases.find((n) => n.id !== other.id) as PurchaseRow
    made.push(purchase.id)
    await page.goto(`/purchases/${purchase.id}`)
    await page.getByRole("button", { name: "Terima Barang" }).click()
    const receive = page.getByRole("dialog", { name: /^Terima Barang PB-/ })
    await receive.getByLabel(/^No\. Nota/).fill(`${seed.prefix}-POPUP`)
    await receive.getByLabel(/^Ongkir/).fill("20.000")
    await receiveWithFile(page)
    await expect(page.getByText("Diterima", { exact: true }).first()).toBeVisible()
    const stored = await api<PurchaseRow>("GET", `/purchases/${purchase.id}`)
    expect(stored).toMatchObject({ receiptNo: `${seed.prefix}-POPUP`, status: "received" })
    await expect(page.getByRole("row").filter({ hasText: item.name })).toContainText("Rp12.000")
  })

  test("a PO bought from 2 vendors is monitored until covered", async ({ page, seed }) => {
    const client = await seed.client()
    const vendors = [await seed.vendor(), await seed.vendor()]
    const items = [
      await seed.item({ vendor: vendors[0], cost: 10_000, label: "Lampu" }),
      await seed.item({ vendor: vendors[1], cost: 5_000, label: "Tali" }),
    ]
    const q = await seed.quotation({
      client,
      lines: items.map((item) => ({ item, qty: 4, price: 15_000 })),
    })
    const po = await seed.accept(q.id)
    await page.addInitScript(() => {
      Object.defineProperty(window, "showSaveFilePicker", { value: undefined })
    })
    // Stub the PDF, CI has no lualatex.
    await page.route(`**/api/v1/purchases/by-po/${po.id}/pdf`, async (route) => {
      const response = await route.fetch()
      await route.fulfill({
        response,
        status: 200,
        contentType: "application/pdf",
        body: "%PDF-1.7\n%%EOF\n",
      })
    })

    await page.goto(`/purchase-needs?po=${po.id}`)
    await page.getByRole("button", { name: "Buat 2 Nota Sekaligus" }).click()
    const dialog = page.getByRole("dialog", { name: "Buat 2 Nota Sekaligus?" })
    await dialog.getByLabel("Perkiraan Tiba").fill(wibDay(3))
    await dialog.getByRole("button", { name: "Buat Nota" }).click()
    await expect(page.getByText("Berhasil membuat 2 nota pembelian.")).toBeVisible()

    const purchases = (await api<PoCoverage>("GET", `/purchases/by-po/${po.id}`)).purchases
    made.push(...purchases.map((n) => n.id))
    expect(purchases).toHaveLength(2)

    await page.goto(`/purchases?q=${encodeURIComponent(po.poNumber ?? "")}`)
    await expect(page.getByRole("row").filter({ hasText: client.name })).toContainText("0 dari 2")
    await page.getByRole("link", { name: po.poNumber ?? "" }).click()
    await expect(page.getByRole("heading", { name: /^Pembelian / })).toBeVisible()
    const goods = page.getByRole("region", { name: "Daftar Barang" })
    const row = goods.getByRole("row").filter({ hasText: items[0].name })
    await expect(row).toContainText(vendors[0].name)
    await expect(row).toContainText("Dipesan")

    const purchase = purchases.find((n) => n.vendorId === vendors[0].id)
    await movePurchase(page, purchase?.purchaseNo, "Dikirim")
    await expect(row).toContainText("Dikirim")
    // Receiving waits for the nota file.
    await expect(page.getByRole("button", { name: /^Unggah berkas nota/ })).toHaveCount(2)
    await movePurchase(page, purchase?.purchaseNo, "Diterima")
    const receive = page.getByRole("dialog", { name: `Terima Barang ${purchase?.purchaseNo}` })
    await receive.getByRole("button", { name: "Terima Barang" }).click()
    await expect(receive.getByRole("alert")).toHaveText(
      "Unggah berkas nota dulu sebelum barang diterima.",
    )
    await receive.getByLabel(/^Berkas Nota/).setInputFiles(receiptFile)
    await receive.getByRole("button", { name: "Terima Barang" }).click()
    await expect(receive).toBeHidden()
    await expect(row).toContainText("Diterima")
    await expect(page.getByRole("button", { name: /^Unggah berkas nota/ })).toHaveCount(1)

    // Find a line among many.
    await goods.getByRole("button", { name: "Diterima (1)" }).click()
    await expect(goods.getByRole("row")).toHaveCount(2)
    await expect(page).toHaveURL(/status=received/)
    await goods.getByRole("button", { name: "Semua (2)" }).click()
    await goods.getByRole("textbox").fill("tali")
    await expect(goods.getByRole("row")).toHaveCount(2)
    await expect(goods.getByRole("button", { name: "Dipesan (1)" })).toBeVisible()
    await goods.getByRole("textbox").fill("")
    await page.getByRole("button", { name: `Lihat berkas nota ${purchase?.purchaseNo}` }).click()
    const preview = page.getByRole("dialog", { name: `Berkas Nota ${purchase?.purchaseNo}` })
    await expect(preview.locator("iframe")).toBeVisible()
    await preview.getByRole("button", { name: "Tutup" }).click()

    const download = page.waitForEvent("download")
    await page.getByRole("button", { name: "Unduh PDF" }).click()
    expect((await download).suggestedFilename()).toMatch(/^Purchase_List_.*\.pdf$/)
  })

  test("a late purchase is bought again, then cancelled", async ({ page, seed }) => {
    const { vendor, item, need, po } = await orderWithNeed(seed)
    const late = await apiPurchase(seed, vendor, item, {
      qty: 10,
      poItemId: need.poItemId,
      late: true,
    })
    await page.goto("/purchases?status=late")
    await expect(page.getByRole("link", { name: po.poNumber ?? "" })).toBeVisible()
    await page.goto(`/purchases/po/${po.id}`)
    const goods = page.getByRole("region", { name: "Daftar Barang" })
    await expect(goods.getByRole("row").filter({ hasText: item.name })).toContainText("Terlambat")
    await page.getByRole("link", { name: `Beli ulang ${late.purchaseNo}` }).click()
    await expect(page.getByRole("heading", { name: "Nota Pembelian Baru" })).toBeVisible()
    await expect(page.getByLabel("Jumlah baris 1")).toHaveValue("10")
    await expect(page.getByLabel("Untuk baris 1")).toHaveValue(String(need.poItemId))
    await page.getByLabel("Berkas Nota").setInputFiles({
      name: "receipt.xlsx",
      mimeType: "application/vnd.ms-excel",
      buffer: Buffer.from("x"),
    })
    await expect(page.getByText(/^Format berkas nota tidak didukung/)).toBeVisible()
    await page.getByLabel("Berkas Nota").setInputFiles({
      name: "receipt.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]),
    })
    await page.getByRole("button", { name: "Simpan dan Terima Barang" }).click()
    await track(page)
    await expect(page.getByRole("button", { name: /^Lihat berkas nota/ })).toBeVisible()

    await page.goto(`/purchases/po/${po.id}`)
    await movePurchase(page, late.purchaseNo, "Dibatalkan")
    const dialog = page.getByRole("dialog", { name: `Batalkan Pembelian ${late.purchaseNo}?` })
    await dialog.getByLabel(/^Alasan Pembatalan/).fill("Terlalu lama")
    await dialog.getByRole("button", { name: "Batalkan Pembelian" }).click()
    await expect(dialog).toBeHidden()
    const row = goods.getByRole("row").filter({ hasText: item.name })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText("Diterima")
  })

  test("an unticked line is left to buy later", async ({ page, seed }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const now = await seed.item({ vendor, cost: 10_000, label: "Lampu" })
    const later = await seed.item({ vendor, cost: 5_000, label: "Tali" })
    const q = await seed.quotation({
      client,
      lines: [now, later].map((item) => ({ item, qty: 4, price: 15_000 })),
    })
    const po = await seed.accept(q.id)
    await page.goto(`/purchase-needs?po=${po.id}`)
    await page.getByRole("checkbox", { name: new RegExp(`^Pilih ${later.name} `) }).uncheck()
    await page.getByRole("button", { name: `Buat nota ${vendor.name}` }).click()
    const dialog = page.getByRole("dialog", { name: `Buat Nota ${vendor.name}?` })
    await expect(dialog).toContainText(now.name)
    await expect(dialog).not.toContainText(later.name)
    await dialog.getByRole("button", { name: "Buat Nota" }).click()
    await expect(page.getByText(/^Nota PB-.* dibuat\.$/)).toBeVisible()
    const { purchases, lines } = await api<PoCoverage>("GET", `/purchases/by-po/${po.id}`)
    made.push(...purchases.map((n) => n.id))
    expect(lines.map((l) => Number(l.orderedQty))).toEqual([4, 0])

    // Only the unticked line stays, unticked.
    await expect(page.getByRole("row").filter({ hasText: now.name })).toHaveCount(0)
    const left = page.getByRole("checkbox", { name: new RegExp(`^Pilih ${later.name} `) })
    await expect(left).not.toBeChecked()
    await expect(page.getByRole("button", { name: `Buat nota ${vendor.name}` })).toHaveCount(0)
  })

  test("a receipt that stopped halfway is finished from the same dialog", async ({
    page,
    seed,
  }) => {
    const { vendor, item, po, need } = await orderWithNeed(seed)
    const p = await apiPurchase(seed, vendor, item, { qty: 10, poItemId: need.poItemId })
    await page.goto(`/purchases/po/${po.id}`)
    await movePurchase(page, p.purchaseNo, "Diterima")
    const dialog = page.getByRole("dialog", { name: `Terima Barang ${p.purchaseNo}` })
    await dialog.getByLabel(/^No\. Nota/).fill(`${seed.prefix}-ULANG`)
    await dialog.getByLabel(/^Ongkir/).fill("20.000")
    // The nota and file are saved, not the status.
    await page.route(
      `**/purchases/${p.id}/status`,
      (route) => route.fulfill({ status: 500, body: "{}" }),
      { times: 1 },
    )
    await receiveWithFile(page)
    await expect(page.getByText("Gagal mengubah status.")).toBeVisible()
    await expect(dialog.getByLabel(/^Berkas Nota/)).toHaveCount(0)
    await dialog.getByRole("button", { name: "Terima Barang" }).click()
    await expect(dialog).toBeHidden()
    expect(await api<PurchaseRow>("GET", `/purchases/${p.id}`)).toMatchObject({
      status: "received",
      receiptNo: `${seed.prefix}-ULANG`,
      shippingCost: "20000.00",
    })
  })

  test("a stock take whose answer was lost is not taken twice", async ({ page, seed }) => {
    const { item, po, need } = await orderWithNeed(seed)
    await api("POST", "/stock/opening", {
      itemId: item.id,
      unitId: need.unitId,
      qty: "30",
      unitCost: "9000",
    })
    await page.goto(`/purchases/po/${po.id}`)
    await page.getByRole("button", { name: `Ambil ${item.name} dari stok` }).click()
    const dialog = page.getByRole("dialog", { name: "Ambil dari Stok" })
    await expect(dialog.getByLabel(/^Jumlah/)).toHaveValue("10")
    await page.route(
      "**/stock/takes",
      async (route) => {
        await route.fetch()
        await route.abort("connectionreset")
      },
      { times: 1 },
    )
    await dialog.getByRole("button", { name: "Ambil", exact: true }).click()
    await expect(dialog.getByRole("alert")).toContainText("Data ini mungkin sudah tersimpan.")
    await expect(dialog).toContainText("PO masih perlu 0 PCS, stok tersedia 20 PCS.")
    await dialog.getByRole("button", { name: "Ambil", exact: true }).click()
    await expect(dialog.getByLabel(/^Jumlah/)).toHaveAttribute("aria-invalid", "true")
    const [line] = (await api<PoCoverage>("GET", `/purchases/by-po/${po.id}`)).lines
    expect([Number(line.takenQty), Number(line.stockQty)]).toEqual([10, 20])
    // The PO cancels only without costs.
    await api("POST", "/stock/returns", { poItemId: line.poItemId, qty: "10" })
  })

  test("another vendor fills a PO line already ordered", async ({ page, seed }) => {
    const { vendor, item, need } = await orderWithNeed(seed)
    const late = await apiPurchase(seed, vendor, item, { qty: 10, poItemId: need.poItemId })
    const other = await seed.vendor()
    await page.goto(`/purchases/add?needs=${need.poItemId}`)
    await expect(page.getByRole("combobox", { name: "Produk baris 1" })).toHaveValue(item.name)
    await expect(page.getByLabel("Jumlah baris 1")).toHaveValue("")
    await expect(page.getByLabel("Untuk baris 1")).toHaveValue(String(need.poItemId))
    await pick(page, /^Vendor/, other.name)
    await page.getByLabel("Jumlah baris 1").fill("10")
    await page.getByLabel("Harga satuan baris 1").fill("11.000")
    await page.getByLabel("Berkas Nota").setInputFiles(receiptFile)
    await page.getByRole("button", { name: "Simpan dan Terima Barang" }).click()
    // Asked once, the second save goes through.
    await expect(page.getByText(/^Sudah dipesan di nota lain/)).toBeVisible()
    await page.getByRole("button", { name: "Simpan dan Terima Barang" }).click()
    await track(page)
    await expect(page.getByText("Diterima", { exact: true }).first()).toBeVisible()

    // The late goods become stock.
    await page.goto(`/purchases/${late.id}`)
    await page.getByRole("button", { name: "Terima Barang" }).click()
    await receiveWithFile(page)
    await expect(page.getByRole("row").filter({ hasText: item.name })).toContainText(
      "Masuk stok 10 PCS",
    )
  })

  test("a purchase for stock", async ({ page, seed }) => {
    const vendor = await seed.vendor()
    const item = await seed.item()
    await page.goto("/purchase-needs")
    await page.getByRole("link", { name: "Pembelian Tanpa PO" }).click()
    await pick(page, /^Vendor/, vendor.name)
    await pick(page, "Produk baris 1", item.name)
    await expect(page.getByRole("combobox", { name: "Satuan baris 1" })).toHaveValue("PCS")
    // The missing price caption shows here.
    await expect(page.getByText("Harga belum diisi")).toBeVisible()
    const cells = page
      .locator("tbody tr")
      .first()
      .locator("input:visible, select, button[aria-label^=Hapus]")
    const middles = await cells.evaluateAll((all) =>
      all.map((el) => el.getBoundingClientRect()).map((r) => Math.round(r.top + r.height / 2)),
    )
    expect(middles).toHaveLength(6)
    expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(1)
    await page.getByLabel("Jumlah baris 1").fill("5")
    await page.getByLabel("Harga satuan baris 1").fill("2.500")
    await expect(page.getByLabel("Untuk baris 1")).toHaveValue("")
    await page.getByLabel("Berkas Nota").setInputFiles(receiptFile)
    await page.getByRole("button", { name: "Simpan dan Terima Barang" }).click()
    await track(page)
    await expect(page.getByRole("row").filter({ hasText: item.name })).toContainText("Stok")

    await page.goto("/stock")
    await page.getByPlaceholder("Cari produk atau kode IMPA...").fill(item.name)
    const row = page.getByRole("row").filter({ hasText: item.name })
    await expect(row).toContainText("5")
    await expect(row).toContainText("Rp12.500")
  })

  test("a removed line is not saved", async ({ page, seed }) => {
    const vendor = await seed.vendor()
    const kept = await seed.item()
    const dropped = await seed.item()
    await page.goto("/purchases/add")
    await pick(page, /^Vendor/, vendor.name)
    await pick(page, "Produk baris 1", dropped.name)
    await page.getByRole("button", { name: "Tambah Baris" }).click()
    await pick(page, "Produk baris 2", kept.name)
    await page.getByLabel("Jumlah baris 2").fill("3")
    await page.getByLabel("Harga satuan baris 2").fill("4.000")
    await page.getByRole("button", { name: "Hapus baris 1" }).click()
    await expect(page.getByLabel("Jumlah baris 1")).toHaveValue("3")
    await page.getByRole("button", { name: "Simpan sebagai Dipesan" }).click()
    await track(page)
    await expect(page.getByRole("row").filter({ hasText: kept.name })).toContainText("Rp12.000")
    await expect(page.getByText(dropped.name)).toHaveCount(0)
  })

  test("a purchase without its receipt file still saves", async ({ page, seed }) => {
    const { need } = await orderWithNeed(seed)
    await page.goto(`/purchases/add?needs=${need.poItemId}`)
    await expect(page.getByLabel("Harga satuan baris 1")).not.toHaveValue("")
    await page.getByRole("button", { name: "Simpan dan Terima Barang" }).click()
    const refusal = page.getByText("Unggah berkas nota dulu sebelum barang diterima.")
    await expect(refusal).toBeVisible()
    await page.getByRole("button", { name: "Simpan sebagai Dipesan" }).click()
    await track(page)
    await expect(page.getByRole("button", { name: /^Unggah berkas nota/ })).toBeVisible()
  })

  test("a price may stay blank while ordered but is required on receipt", async ({
    page,
    seed,
  }) => {
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 10_000 })
    await page.goto("/purchases/add")
    await pick(page, /^Vendor/, vendor.name)
    await pick(page, "Produk baris 1", item.name)
    await page.getByLabel("Jumlah baris 1").fill("4")
    await expect(page.getByText("Harga belum diisi")).toBeVisible()
    await page.getByLabel("Berkas Nota").setInputFiles(receiptFile)
    await page.getByRole("button", { name: "Simpan sebagai Dipesan" }).click()
    const id = await track(page)
    const row = page.getByRole("row").filter({ hasText: item.name })
    await expect(row).toContainText("Harga belum diisi")
    await page.getByRole("button", { name: "Terima Barang" }).click()
    const receive = page.getByRole("dialog", { name: /^Terima Barang PB-/ })
    await receive.getByRole("button", { name: "Terima Barang" }).click()
    await expect(
      page.getByText(`Isi harga ${item.name} dulu sebelum barang diterima.`),
    ).toBeVisible()

    await receive.getByRole("link", { name: "Ubah Nota Dulu" }).click()
    await page.getByLabel("Harga satuan baris 1").fill("7.500")
    await page.getByRole("button", { name: "Simpan dan Terima Barang" }).click()
    await page.waitForURL(new RegExp(`/purchases/${id}$`))
    await expect(row).toContainText("Rp30.000")
    await expect(page.getByText("Diterima", { exact: true }).first()).toBeVisible()
  })

  test("a purchase is cancelled with a reason", async ({ page, seed }) => {
    const vendor = await seed.vendor()
    const item = await seed.item()
    const p = await apiPurchase(seed, vendor, item)
    await page.goto(`/purchases/${p.id}`)
    await expect(page.getByText("Dipesan", { exact: true }).first()).toBeVisible()
    await page.getByRole("button", { name: "Batalkan Pembelian" }).click()
    const dialog = page.getByRole("dialog", { name: /^Batalkan Pembelian PB-/ })
    await dialog.getByRole("button", { name: "Batalkan Pembelian" }).click()
    await expect(dialog.getByText("Alasan pembatalan wajib diisi.")).toBeVisible()
    await dialog.getByLabel(/^Alasan Pembatalan/).fill("Vendor tidak punya barang")
    await dialog.getByRole("button", { name: "Batalkan Pembelian" }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText("Dibatalkan", { exact: true }).first()).toBeVisible()
    await expect(page.getByText("Alasan pembatalan: Vendor tidak punya barang")).toBeVisible()
    await expect(page.getByRole("link", { name: "Ubah" })).toHaveCount(0)
  })

  test("received goods move to stock from the purchase detail", async ({ page, seed }) => {
    const { vendor, item, need } = await orderWithNeed(seed)
    const p = await apiPurchase(seed, vendor, item, {
      qty: 10,
      poItemId: need.poItemId,
      receive: true,
    })
    await page.goto(`/purchases/${p.id}`)
    await page.getByRole("button", { name: `Pindahkan ${item.name} ke stok` }).click()
    const dialog = page.getByRole("dialog", { name: "Pindahkan ke Stok" })
    await expect(dialog.getByLabel(/^Jumlah/)).toHaveValue("10")
    await dialog.getByLabel(/^Jumlah/).fill("11")
    await dialog.getByRole("button", { name: "Pindahkan" }).click()
    await expect(dialog.getByText("Paling banyak 10 sesuai bagian PO.")).toBeVisible()
    await dialog.getByLabel(/^Jumlah/).fill("4")
    await dialog.getByRole("button", { name: "Pindahkan" }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole("row").filter({ hasText: item.name })).toContainText(
      "Masuk stok 4 PCS",
    )
  })

  test("ordered goods move to stock before receipt", async ({ page, seed }) => {
    const { vendor, item, need } = await orderWithNeed(seed)
    const p = await apiPurchase(seed, vendor, item, { qty: 10, poItemId: need.poItemId })
    await page.goto(`/purchases/${p.id}`)
    await page.getByRole("button", { name: `Pindahkan ${item.name} ke stok` }).click()
    const dialog = page.getByRole("dialog", { name: "Pindahkan ke Stok" })
    await expect(dialog).toContainText("Barangnya belum diterima.")
    await dialog.getByLabel(/^Jumlah/).fill("4")
    await dialog.getByRole("button", { name: "Pindahkan" }).click()
    await expect(
      page.getByText("Barang dialihkan ke stok, masuk saat barang diterima."),
    ).toBeVisible()
    // The nota splits, nothing arrives yet.
    await expect(page.getByRole("row").filter({ hasText: item.name })).toHaveCount(2)
    await page.getByRole("button", { name: "Terima Barang" }).click()
    await receiveWithFile(page)
    await expect(page.getByText("Barang diterima.")).toBeVisible()
    await expect(page.getByRole("cell", { name: "Stok", exact: true })).toBeVisible()
  })

  test("a purchase changed elsewhere is reloaded", async ({ page, seed }) => {
    const vendor = await seed.vendor()
    const item = await seed.item()
    const p = await apiPurchase(seed, vendor, item)
    await page.goto(`/purchases/${p.id}`)
    await expect(page.getByRole("button", { name: "Terima Barang" })).toBeVisible()
    await receivePurchase(p.id)
    await page.getByRole("button", { name: "Terima Barang" }).click()
    await receiveWithFile(page)
    await expect(page.getByText(/^Pembelian ini baru saja berubah\./)).toBeVisible()
    await expect(page.getByText("Diterima", { exact: true }).first()).toBeVisible()
  })

  test("an unsaved purchase form asks before it is left", async ({ page, seed }) => {
    const { need } = await orderWithNeed(seed)
    await page.goto(`/purchases/add?needs=${need.poItemId}`)
    await expect(page.getByRole("combobox", { name: "Produk baris 1" })).not.toHaveValue("")
    const menu = page.getByRole("navigation").getByRole("link", { name: "Stock" })
    await page.getByLabel("No. Nota").fill("N-1")
    await menu.click()
    const dialog = page.getByRole("dialog", { name: "Tinggalkan Halaman Ini?" })
    await dialog.getByRole("button", { name: "Tetap di Sini" }).click()
    await expect(page.getByLabel("No. Nota")).toHaveValue("N-1")
    await menu.click()
    await dialog.getByRole("button", { name: "Tinggalkan" }).click()
    await expect(page).toHaveURL(/\/stock$/)
  })

  test("a line stays on its PO while its product and unit are the same", async ({ page, seed }) => {
    const { item, need } = await orderWithNeed(seed)
    const other = await seed.item()
    await page.goto(`/purchases/add?needs=${need.poItemId}`)
    const target = page.getByLabel("Untuk baris 1")
    await expect(target).toHaveValue(String(need.poItemId))
    await pick(page, "Produk baris 1", other.name)
    await expect(target).toHaveValue("")
    await expect(page.getByText(/^Tidak lagi untuk /)).toBeVisible()
    await pick(page, "Produk baris 1", item.name)
    await expect(target).toHaveValue(String(need.poItemId))
    await expect(page.getByText(/^Tidak lagi untuk /)).toHaveCount(0)

    const unit = page.getByRole("combobox", { name: "Satuan baris 1" })
    await unit.fill("BOX")
    await page.getByRole("option", { name: /^BOX/ }).first().click()
    await expect(unit).toHaveValue("BOX")
    await expect(target).toHaveValue("")
    await unit.fill("PCS")
    await page.getByRole("option", { name: /^PCS/ }).first().click()
    await expect(target).toHaveValue(String(need.poItemId))
  })

  test("a refused save points at the wrong field", async ({ page }) => {
    // A malformed PO opens blank.
    await page.goto("/purchases/add?needs=abc")
    await expect(page.getByRole("combobox", { name: "Produk baris 1" })).toHaveValue("")
    await page.getByRole("button", { name: "Simpan dan Terima Barang" }).click()
    await expect(page.getByRole("combobox", { name: /^Vendor/ })).toBeFocused()
    await expect(
      page.getByRole("combobox", { name: "Produk baris 1" }),
    ).toHaveAccessibleDescription(/Pilih produk/)
  })

  test("a failed load of the needs page says so", async ({ page }) => {
    await page.route("**/purchases/needs?**", (r) => r.fulfill({ status: 500, body: "{}" }))
    await page.goto("/purchase-needs")
    await expect(page.getByText("Gagal memuat kebutuhan PO.")).toBeVisible({ timeout: 20_000 })
    await page.unroute("**/purchases/needs?**")
    await page.getByRole("button", { name: "Coba Lagi" }).click()
    await expect(page.getByText("Gagal memuat kebutuhan PO.")).toHaveCount(0)
  })
})

test.describe("as the finance head", () => {
  test.use({ session: "finance" })

  test("finance sees purchases without the edit button", async ({ page, seed }) => {
    const vendor = await seed.vendor()
    const item = await seed.item()
    const p = await apiPurchase(seed, vendor, item)
    await page.goto("/purchases/receipts")
    await expect(page.getByRole("heading", { name: "Catatan Pembelian" })).toBeVisible()
    await expect(page.getByRole("link", { name: "Tambah Pembelian" })).toHaveCount(0)
    await expect(page.getByRole("link", { name: "Per PO" })).toHaveCount(0)
    await expect(page.getByRole("link", { name: p.purchaseNo })).toBeVisible()
    await page.goto(`/purchases/${p.id}`)
    await expect(page.getByRole("heading", { name: `Pembelian ${p.purchaseNo}` })).toBeVisible()
    await expect(page.getByRole("link", { name: "Ubah" })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Terima Barang" })).toHaveCount(0)
    await expect(page.getByRole("button", { name: /^Unggah berkas nota/ })).toHaveCount(0)
  })
})
