import type { Page } from "@playwright/test"
import type { PurchaseNeedRow, PurchaseRow } from "../src/types/generated"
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

// PO with one line.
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
  opts: { qty?: number; poItemId?: number; receive?: boolean } = {},
): Promise<PurchaseRow> {
  const units = await api<{ id: number; code: string }[]>("GET", "/units")
  const pcs = units.find((u) => u.code === "PCS")?.id
  const p = await api<PurchaseRow>("POST", "/purchases", {
    vendorId: vendor.id,
    purchaseDate: new Date().toISOString().slice(0, 10),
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
    receive: opts.receive,
  })
  made.push(p.id)
  return p
}

// Picks a search hit.
async function pick(page: Page, label: RegExp | string, query: string) {
  await page.getByRole("combobox", { name: label }).fill(query)
  await page
    .getByRole("option", { name: new RegExp(query) })
    .first()
    .click()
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

  test("Buat pembelian dari Perlu Dibeli lalu terima", async ({ page, seed }) => {
    const { vendor, item, po } = await orderWithNeed(seed)
    await page.goto(`/purchase-needs?po=${po.id}`)
    await expect(page.getByRole("heading", { name: "Perlu Dibeli" })).toBeVisible()
    const row = page.getByRole("row").filter({ hasText: item.name })
    await expect(row).toContainText("10 PCS")
    await row.getByRole("checkbox").check()
    await page.getByRole("button", { name: /^Buat Pembelian/ }).click()

    await expect(page.getByRole("heading", { name: "Tambah Pembelian" })).toBeVisible()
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
    await page.getByRole("button", { name: "Simpan dan Terima Barang" }).click()

    await track(page)
    await expect(page.getByRole("heading", { name: /^Pembelian PB-/ })).toBeVisible()
    await expect(page.getByText("Diterima", { exact: true }).first()).toBeVisible()
    await expect(page.getByRole("row").filter({ hasText: item.name })).toContainText("Rp12.000")

    await page.goto(`/purchase-needs?po=${po.id}`)
    await expect(
      page.getByRole("cell", { name: "Tidak ada hasil untuk filter ini." }),
    ).toBeVisible()
  })

  test("Penjual lain mengisi baris PO yang sudah dipesan", async ({ page, seed }) => {
    const { vendor, item, need, po } = await orderWithNeed(seed)
    const late = await apiPurchase(seed, vendor, item, { qty: 10, poItemId: need.poItemId })
    const other = await seed.vendor()
    await page.goto(`/purchases/add?po=${po.id}`)
    await expect(page.getByRole("combobox", { name: "Produk baris 1" })).toHaveValue(item.name)
    await expect(page.getByLabel("Jumlah baris 1")).toHaveValue("")
    await expect(page.getByLabel("Untuk baris 1")).toHaveValue(String(need.poItemId))
    await pick(page, /^Vendor/, other.name)
    await page.getByLabel("Jumlah baris 1").fill("10")
    await page.getByLabel("Harga satuan baris 1").fill("11.000")
    await page.getByRole("button", { name: "Simpan dan Terima Barang" }).click()
    await track(page)
    await expect(page.getByText("Diterima", { exact: true }).first()).toBeVisible()

    // The late goods become stock.
    await page.goto(`/purchases/${late.id}`)
    await page.getByRole("button", { name: "Terima Barang" }).click()
    await expect(page.getByRole("row").filter({ hasText: item.name })).toContainText(
      "Masuk stok 10 PCS",
    )
  })

  test("Pembelian untuk stok", async ({ page, seed }) => {
    const vendor = await seed.vendor()
    const item = await seed.item()
    await page.goto("/purchases")
    await page.getByRole("link", { name: "Tambah Pembelian" }).click()
    await pick(page, /^Vendor/, vendor.name)
    await pick(page, "Produk baris 1", item.name)
    await expect(page.getByRole("combobox", { name: "Satuan baris 1" })).toHaveValue("PCS")
    await page.getByLabel("Jumlah baris 1").fill("5")
    await page.getByLabel("Harga satuan baris 1").fill("2.500")
    await expect(page.getByLabel("Untuk baris 1")).toHaveValue("")
    await page.getByRole("button", { name: "Simpan dan Terima Barang" }).click()
    await track(page)
    await expect(page.getByRole("row").filter({ hasText: item.name })).toContainText("Stok")

    await page.goto("/stock")
    await page.getByPlaceholder("Cari produk atau kode IMPA...").fill(item.name)
    const row = page.getByRole("row").filter({ hasText: item.name })
    await expect(row).toContainText("5")
    await expect(row).toContainText("Rp12.500")
  })

  test("Batalkan pembelian dengan alasan", async ({ page, seed }) => {
    const vendor = await seed.vendor()
    const item = await seed.item()
    const p = await apiPurchase(seed, vendor, item)
    await page.goto(`/purchases/${p.id}`)
    await expect(page.getByText("Dipesan", { exact: true }).first()).toBeVisible()
    await page.getByRole("button", { name: "Batalkan Pembelian" }).click()
    const dialog = page.getByRole("dialog", { name: "Batalkan Pembelian?" })
    await dialog.getByRole("button", { name: "Batalkan Pembelian" }).click()
    await expect(dialog.getByText("Alasan pembatalan wajib diisi.")).toBeVisible()
    await dialog.getByLabel(/^Alasan Pembatalan/).fill("Vendor tidak punya barang")
    await dialog.getByRole("button", { name: "Batalkan Pembelian" }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText("Dibatalkan", { exact: true }).first()).toBeVisible()
    await expect(page.getByText("Alasan pembatalan: Vendor tidak punya barang")).toBeVisible()
    await expect(page.getByRole("link", { name: "Ubah" })).toHaveCount(0)
  })

  test("Pindahkan ke stok dari detail pembelian", async ({ page, seed }) => {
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

  test("Alihkan pesanan ke stok sebelum diterima", async ({ page, seed }) => {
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
    await expect(page.getByText("Barang diterima.")).toBeVisible()
    await expect(page.getByRole("cell", { name: "Stok", exact: true })).toBeVisible()
  })

  test("Nota yang berubah di tempat lain dimuat ulang", async ({ page, seed }) => {
    const vendor = await seed.vendor()
    const item = await seed.item()
    const p = await apiPurchase(seed, vendor, item)
    await page.goto(`/purchases/${p.id}`)
    await expect(page.getByRole("button", { name: "Terima Barang" })).toBeVisible()
    await api(
      "PATCH",
      `/purchases/${p.id}/status`,
      { to: "received" },
      { "If-Match": String(p.rowVersion) },
    )
    await page.getByRole("button", { name: "Terima Barang" }).click()
    await expect(page.getByText(/^Pembelian ini baru saja berubah\./)).toBeVisible()
    await expect(page.getByText("Diterima", { exact: true }).first()).toBeVisible()
  })

  test("Form yang belum disimpan bertanya sebelum ditinggalkan", async ({ page, seed }) => {
    const { po } = await orderWithNeed(seed)
    await page.goto(`/purchases/add?po=${po.id}`)
    await expect(page.getByRole("combobox", { name: "Produk baris 1" })).not.toHaveValue("")
    const menu = page.getByRole("navigation").getByRole("link", { name: "Stok Barang" })
    await page.getByLabel("No. Nota").fill("N-1")
    await menu.click()
    const dialog = page.getByRole("dialog", { name: "Tinggalkan Halaman Ini?" })
    await dialog.getByRole("button", { name: "Tetap di Sini" }).click()
    await expect(page.getByLabel("No. Nota")).toHaveValue("N-1")
    await menu.click()
    await dialog.getByRole("button", { name: "Tinggalkan" }).click()
    await expect(page).toHaveURL(/\/stock$/)
  })

  test("Baris tetap untuk PO selama produk dan satuannya sama", async ({ page, seed }) => {
    const { item, po, need } = await orderWithNeed(seed)
    const other = await seed.item()
    await page.goto(`/purchases/add?po=${po.id}`)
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

  test("Simpan yang ditolak menunjuk isian yang salah", async ({ page }) => {
    // A malformed PO opens blank.
    await page.goto("/purchases/add?po=abc")
    await expect(page.getByRole("combobox", { name: "Produk baris 1" })).toHaveValue("")
    await page.getByRole("button", { name: "Simpan dan Terima Barang" }).click()
    await expect(page.getByRole("combobox", { name: /^Vendor/ })).toBeFocused()
    await expect(
      page.getByRole("combobox", { name: "Produk baris 1" }),
    ).toHaveAccessibleDescription(/Pilih produk/)
  })

  test("Perlu Dibeli yang gagal dimuat bilang gagal", async ({ page }) => {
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

  test("finance melihat tanpa tombol ubah", async ({ page, seed }) => {
    const vendor = await seed.vendor()
    const item = await seed.item()
    const p = await apiPurchase(seed, vendor, item)
    await page.goto("/purchases")
    await expect(page.getByRole("heading", { name: "Daftar Pembelian" })).toBeVisible()
    await expect(page.getByRole("link", { name: "Tambah Pembelian" })).toHaveCount(0)
    await page.goto(`/purchases/${p.id}`)
    await expect(page.getByRole("heading", { name: `Pembelian ${p.purchaseNo}` })).toBeVisible()
    await expect(page.getByRole("link", { name: "Ubah" })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Terima Barang" })).toHaveCount(0)
    await page.goto("/purchase-needs")
    await expect(page.getByRole("button", { name: /^Buat Pembelian/ })).toHaveCount(0)
  })
})
