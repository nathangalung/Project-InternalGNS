import { randomInt } from "node:crypto"
import type { Locator, Page } from "@playwright/test"
import { wibDay } from "./support/invoices"
import { expect, expireVendorPrice, indonesianDate, test } from "./support/purchasing"
import {
  api,
  deactivate,
  expectNotInCatalog,
  idFrom,
  insertUnreachableContact,
  rupiah,
  type SalesSeed,
  setQuotationLegacyNo,
  uniqueImpa,
} from "./support/sales"
import { xlsx } from "./support/xlsx"

// Quotation flows through the UI.

type Request = { requestText: string; matchStatus: string }

const ROMAN_MONTHS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"]

// Letters no fixture shares.
function randomWord(): string {
  return Array.from({ length: 10 }, () => String.fromCharCode(65 + randomInt(26))).join("")
}

// Amount next to a label.
function amountAfter(scope: Locator, label: string): Locator {
  return scope.getByText(label, { exact: true }).locator("xpath=following-sibling::*[1]")
}

function costBreakdown(page: Page): Locator {
  return page.getByRole("heading", { name: "Rincian Biaya" }).locator("xpath=..")
}

// Rupiah figure after a label.
function figure(text: string, label: string): number {
  const m = text.match(new RegExp(`${label}\\s*Rp\\s*([\\d.]+)`))
  if (!m) throw new Error(`${label} not found`)
  return Number(m[1].replaceAll(".", ""))
}

async function openStatusMenu(page: Page, current: string): Promise<Locator> {
  await page.getByRole("button", { name: `Status ${current}, ubah status` }).click()
  return page.getByRole("menu")
}

async function expectStatus(page: Page, label: string): Promise<void> {
  await expect(page.getByRole("button", { name: new RegExp(`^Status ${label}`) })).toBeVisible()
}

test.describe("quotation wizard", () => {
  test("creates a draft through every step and the detail repeats its totals", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 100_000 })

    await page.goto("/quotations")
    await page.getByRole("button", { name: "Quotation Baru" }).click()
    await expect(page.getByRole("button", { name: "Lanjut" })).toBeDisabled()

    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()

    await page.getByRole("button", { name: "Tambah Produk" }).click()
    const product = page.getByRole("dialog", { name: "Tambah Produk ke Quotation" })
    await product.getByLabel("Nama Produk Request *").fill(item.name)
    await product.getByLabel("Nama Produk Offer *").fill(item.name)
    await page.getByRole("option", { name: item.name }).click()
    await expect(product.getByRole("combobox", { name: "Satuan *" })).toHaveText(/PCS/)
    await product.getByLabel("Jumlah Produk *").fill("4")
    await product.getByLabel("Nama Vendor *").click()
    await page.getByRole("option", { name: new RegExp(vendor.name) }).click()
    await expect(product.getByLabel("Harga Beli Satuan *")).toHaveValue("100.000")
    await product.getByLabel("Harga Jual Satuan *").fill("150000")
    await product.getByRole("button", { name: "Simpan Data" }).click()
    await expect(product).toBeHidden()

    await page.getByRole("button", { name: "Tambah Diskon" }).click()
    const discount = page.getByRole("dialog", { name: "Diskon Produk" })
    await discount.getByLabel("Persentase Diskon *").fill("10")
    await discount.getByRole("button", { name: "Simpan Data" }).click()
    await expect(page.getByRole("button", { name: "Diskon (10%)" })).toBeVisible()
    await page.getByRole("button", { name: "Lanjut" }).click()

    const cost = page.getByLabel("Biaya Pengiriman *")
    await expect(cost).toBeDisabled()
    await page
      .getByLabel("Alamat Lengkap (Opsional)")
      .fill("Jl. Pelabuhan Raya No. 12, Tanjung Priok")
    await page.getByLabel("Waktu Pengiriman (Hari) *").fill("7")
    await cost.fill("250000")
    await page.getByRole("button", { name: "Lanjut" }).click()

    const create = page.getByRole("button", { name: "Buat Quotation" })
    await expect(create).toBeDisabled()
    await page.getByLabel("Syarat Pembayaran *").fill("30")
    await page.getByLabel("Masa Berlaku (Hari) *").fill("14")
    // Client RFQ number, not our client number.
    const ref = `RFQ-${seed.prefix}`
    await page.getByLabel("No. Referensi Klien").fill(ref)
    const summary = (await page.locator("main").textContent()) ?? ""
    // Total 4 x 150.000 less 10%, minus cost.
    expect(figure(summary, "Total Estimasi Profit")).toBe(140_000)
    const wizardTotal = figure(summary, "Grand Total")
    // Sub Total includes the shipping.
    expect(summary).toContain("Diskon Produk 10%")
    expect(figure(summary, "Sub Total")).toBe(790_000)
    await create.click()

    await expect(page).toHaveURL(/\/quotations$/)
    await page.getByPlaceholder("Cari nomor quotation atau klien...").fill(seed.prefix)
    const row = page.getByRole("row", { name: new RegExp(client.name) })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText("Draf")
    const link = row.getByRole("link").first()
    seed.track("quotation", idFrom(await link.getAttribute("href")))
    await link.click()

    await expectStatus(page, "Draf")
    await expect(page.getByText(ref, { exact: true })).toBeVisible()
    const breakdown = costBreakdown(page)
    await expect(amountAfter(breakdown, "Grand Total")).toHaveText(rupiah(wizardTotal))
    // Total includes 250.000 shipping.
    await expect(amountAfter(breakdown, "Total")).toHaveText(rupiah(850_000))
    await expect(amountAfter(breakdown, "Diskon Produk 10%")).toHaveText(`- ${rupiah(60_000)}`)
    await expect(amountAfter(breakdown, "Sub Total")).toHaveText(rupiah(790_000))
    await expect(breakdown.getByText("Biaya Pengiriman", { exact: true })).toHaveCount(0)
    // Profit is after discount.
    await expect(amountAfter(breakdown, "Total Estimasi Profit")).toHaveText(rupiah(140_000))
  })

  test("a create double clicked and cut off stores 1 quotation and keeps the input", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.locator('input[type="file"][accept=".csv,.xlsx"]').setInputFiles({
      name: "permintaan.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(`Nama;Jumlah;Satuan\n${seed.unknownName("putus")};2;PCS\n`),
    })
    await expect(page.getByText("Menampilkan 1-1 dari 1 produk")).toBeVisible()
    for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByLabel("Syarat Pembayaran *").fill("30")
    await page.getByLabel("Masa Berlaku (Hari) *").fill("14")
    // Stored, but the answer is lost.
    await page.route(/\/api\/v1\/quotations$/, async (route) => {
      if (route.request().method() !== "POST") return route.fallback()
      await route.fetch()
      await route.abort("connectionreset")
    })
    await page.getByRole("button", { name: "Buat Quotation" }).dblclick()
    await expect(
      page.getByText(
        "Koneksi terputus. Data ini mungkin sudah tersimpan. Cek dulu sebelum menyimpan lagi.",
      ),
    ).toBeVisible()
    await expect(page.getByLabel("Syarat Pembayaran *")).toHaveValue("30")
    await expect(page.getByRole("button", { name: "Buat Quotation" })).toBeEnabled()
    await seed.adoptNewestQuotation(client)
    const stored = await api<{ id: number }[]>(
      "GET",
      `/quotations?q=${encodeURIComponent(client.name)}`,
    )
    expect(stored).toHaveLength(1)
  })

  test("a client added inside the wizard gets selected", async ({ page, seed }) => {
    const name = seed.name("Klien Wizard")
    await page.goto("/quotations/add")
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" })
    await expect(crumbs.locator('[aria-current="page"]')).toHaveText("Tambah Quotation")
    await expect(crumbs.locator('[aria-hidden="true"]')).toHaveCount(1)
    await page.getByRole("button", { name: "Tambah Klien Baru" }).click()
    const modal = page.getByRole("dialog", { name: "Tambah Klien" })
    await modal.getByLabel("Nama Perusahaan *").fill(name)
    await modal.getByLabel("Alamat (Opsional)").fill("Jl. Gatot Subroto Kav. 10, Jakarta Selatan")
    await modal.getByLabel("Nama Narahubung *").fill(`${seed.prefix} Narahubung`)
    // Phone or email is required.
    await modal.getByLabel("Email").fill(`${seed.prefix.toLowerCase()}.wizard@example.com`)
    await modal.getByRole("button", { name: "Simpan Data" }).click()
    await expect(modal).toBeHidden()
    await seed.adopt("client", name)

    // Wizard keeps the new client.
    await expect(page.getByRole("heading", { name: "Pilih Produk dan Harga" })).toBeVisible()
    await page.getByRole("button", { name: "Kembali" }).click()
    await expect(page.getByRole("button", { name: new RegExp(name) })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    await expect(page.getByRole("button", { name: "Lanjut" })).toBeEnabled()
  })

  test("the unsearched client picker offers only active clients", async ({ page, seed }) => {
    // Sorts first, lands on picker page 1.
    const dropped = await seed.client({ name: `000 ${seed.prefix} Nonaktif` })
    await deactivate("client", dropped.id)
    // Own client, independent of other tests.
    const kept = await seed.client({ name: `000 ${seed.prefix} Aktif` })
    // Read before load, so later deactivations ignored.
    const clients = await api<{ name: string; isActive: boolean }[]>("GET", "/clients?limit=200")
    const inactive = clients.filter((c) => !c.isActive).map((c) => c.name)
    const listed = page.waitForResponse(
      (r) => new URL(r.url()).pathname.endsWith("/clients") && r.request().method() === "GET",
    )
    await page.goto("/quotations/add")
    await listed
    const options = page.locator("main button[aria-pressed]")
    await expect(options.first()).toBeVisible()
    const shown = await options.allTextContents()
    expect(shown.some((text) => text.includes(kept.name))).toBe(true)
    expect(shown.filter((text) => inactive.some((name) => text.includes(`${name} -`)))).toEqual([])
  })

  test("copying the request to the offer keeps the catalog item's vendors and unit", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 75_000 })

    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Tambah Produk" }).click()

    const product = page.getByRole("dialog", { name: "Tambah Produk ke Quotation" })
    await product.getByLabel("Nama Produk Request *").fill(item.name)
    await product.getByRole("button", { name: "Salin ke Offer" }).click()
    await expect(product.getByLabel("Nama Produk Offer *")).toHaveValue(item.name)
    await expect(product.getByLabel("Kode IMPA Offer")).toHaveValue(item.impaCode)
    // Copied offer is the same catalog item.
    await expect(product.getByRole("combobox", { name: "Satuan *" })).toHaveText(/PCS/)
    await product.getByLabel("Jumlah Produk *").fill("2")
    await product.getByLabel("Nama Vendor *").click()
    await page.getByRole("option", { name: new RegExp(vendor.name) }).click()
    await expect(product.getByLabel("Harga Beli Satuan *")).toHaveValue("75.000")
  })

  test("copying typed text to the offer finds the item and its recommendation", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 82_000 })

    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Tambah Produk" }).click()

    const product = page.getByRole("dialog", { name: "Tambah Produk ke Quotation" })
    // Typed code finds the item regardless.
    await product.getByLabel("Kode IMPA Request").fill(`IMPA ${item.impaCode}`)
    const request = product.getByLabel("Nama Produk Request *")
    await request.fill("nama dari klien")
    await product.getByRole("button", { name: "Salin ke Offer" }).click()
    await expect(product.getByText("Memakai produk katalog yang sama.")).toBeVisible()
    await expect(product.getByLabel("Nama Produk Offer *")).toHaveValue(item.name)
    await expect(product.getByLabel("Kode IMPA Offer")).toHaveValue(item.impaCode)
    // Recommendation fills vendor and harga beli.
    await expect(product.getByLabel("Nama Vendor *")).toHaveValue(vendor.name)
    await expect(product.getByLabel("Harga Beli Satuan *")).toHaveValue("82.000")
  })

  test("copying the request creates a missing product only through the create button", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const name = seed.name("Produk Baru Dari Request")

    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Tambah Produk" }).click()

    const product = page.getByRole("dialog", { name: "Tambah Produk ke Quotation" })
    const request = product.getByLabel("Nama Produk Request *")
    await request.fill(name)
    await product.getByRole("button", { name: "Salin ke Offer" }).click()
    await expect(
      product.getByText("Produk request belum ada di katalog.", { exact: false }),
    ).toBeVisible()
    await expect(product.getByLabel("Nama Produk Offer *")).toHaveValue("")
    await product.getByRole("button", { name: "Buat Produk Baru" }).click()
    const create = page.getByRole("dialog", { name: "Tambah Produk Baru" })
    await expect(create.getByLabel("Nama Produk *")).toHaveValue(name)
    await create.getByRole("button", { name: "Tambahkan" }).click()
    await expect(product.getByLabel("Nama Produk Offer *")).toHaveValue(name)
    expect(await seed.adopt("item", name)).toBeGreaterThan(0)
  })

  test.describe("a code an imported product holds", () => {
    // Buat Produk Baru adds holder.
    async function refusedByHolder(page: Page, seed: SalesSeed) {
      const client = await seed.client()
      const impa = await uniqueImpa()
      const wrong = seed.name("BT BJ SGKT")
      const right = seed.name("Baut Baja M10")

      await page.goto("/quotations/add")
      await page.getByLabel("Cari klien").fill(seed.prefix)
      await page.getByRole("button", { name: new RegExp(client.name) }).click()
      await page.getByRole("button", { name: "Lanjut" }).click()
      await page.getByRole("button", { name: "Tambah Produk" }).click()

      const product = page.getByRole("dialog", { name: "Tambah Produk ke Quotation" })
      const request = product.getByLabel("Nama Produk Request *")
      await product.getByLabel("Kode IMPA Request").fill(impa)
      await request.fill(wrong)
      await product.getByRole("button", { name: "Salin ke Offer" }).click()
      await product.getByRole("button", { name: "Buat Produk Baru" }).click()
      const first = page.getByRole("dialog", { name: "Tambah Produk Baru" })
      await expect(first.getByLabel("Kode IMPA")).toHaveValue(impa)
      await first.getByRole("button", { name: "Tambahkan" }).click()
      await expect(product.getByLabel("Nama Produk Offer *")).toHaveValue(wrong)
      const holder = await seed.adopt("item", wrong)

      const offer = product.getByLabel("Nama Produk Offer *")
      const offerCode = product.getByLabel("Kode IMPA Offer")
      await offer.click()
      await page.getByRole("button", { name: "Tambah Produk Baru" }).click()
      const create = page.getByRole("dialog", { name: "Tambah Produk Baru" })
      await create.getByLabel("Nama Produk *").fill(right)
      await create.getByLabel("Kode IMPA").fill(impa)
      await create.getByRole("button", { name: "Tambahkan" }).click()
      await expect(create.getByText(`Kode IMPA ini sudah dipakai “${wrong}”.`)).toBeVisible()
      return { product, create, offer, offerCode, impa, wrong, right, holder }
    }

    test("renaming the code holder offers it", async ({ page, seed }) => {
      const { create, offer, offerCode, impa, right, holder } = await refusedByHolder(page, seed)
      await create.getByRole("button", { name: `Ganti Nama Jadi “${right}”` }).click()
      await expect(create).toBeHidden()
      await expect(offer).toHaveValue(right)
      await expect(offerCode).toHaveValue(impa)
      const renamed = await api<{ name: string; impaCode: string }>("GET", `/items/${holder}`)
      expect([renamed.name, renamed.impaCode]).toEqual([right, impa])
    })

    test("using the code holder offers it as it is", async ({ page, seed }) => {
      const { create, offer, offerCode, impa, wrong, holder } = await refusedByHolder(page, seed)
      await create.getByRole("button", { name: "Pakai Produk Ini" }).click()
      await expect(create).toBeHidden()
      await expect(offer).toHaveValue(wrong)
      await expect(offerCode).toHaveValue(impa)
      const rows = await api<{ id: number }[]>("GET", `/items?q=${impa}`)
      expect(rows.map((r) => r.id)).toEqual([holder])
    })

    // A sent quotation keeps its name.
    test("renaming a holder leaves its sent quotation as sent", async ({ page, seed }) => {
      const { create, offer, offerCode, impa, wrong, right, holder } = await refusedByHolder(
        page,
        seed,
      )
      const client = await seed.client()
      const filed = { id: holder, name: wrong, impaCode: impa }
      const sent = await seed.quotation({
        client,
        lines: [{ item: filed, qty: 1, price: 150_000 }],
      })
      await seed.send(sent.id)
      await create.getByRole("button", { name: `Ganti Nama Jadi “${right}”` }).click()
      await expect(create).toBeHidden()
      await expect(offer).toHaveValue(right)
      await expect(offerCode).toHaveValue(impa)

      type Line = { itemType: string; offeredName?: string; offeredImpa?: string }
      const detail = await api<{ items: Line[] }>("GET", `/quotations/${sent.id}`)
      const offers = detail.items
        .filter((l) => l.itemType === "product")
        .map((l) => [l.offeredName, l.offeredImpa])
      expect(offers).toEqual([[wrong, impa]])
    })
  })

  test("the detail shows request and offer side by side, a different offer marked", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const same = await seed.item()
    const other = await seed.item()
    const asked = `${seed.prefix} permintaan lain`
    const q = await seed.quotation({
      client,
      lines: [
        { item: same, qty: 1, price: 25_000 },
        { item: other, requested: asked, qty: 1, price: 30_000 },
      ],
    })

    await page.goto(`/quotations/${q.id}`)
    const table = page.getByRole("table")
    await expect(table.getByRole("columnheader", { name: "Permintaan Klien" })).toBeVisible()
    await expect(table.getByRole("columnheader", { name: "Penawaran" })).toBeVisible()
    const plain = table.getByRole("row", { name: new RegExp(same.name) })
    const marked = table.getByRole("row", { name: new RegExp(asked) })
    await expect(marked).toContainText(other.name)
    // Only the differing offer says so.
    await expect(marked).toContainText("Berbeda dari permintaan")
    await expect(plain).not.toContainText("Berbeda dari permintaan")
  })

  test("a failed catalog search stays in the dialog and keeps the lines", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 75_000 })

    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Tambah Produk" }).click()
    const product = page.getByRole("dialog", { name: "Tambah Produk ke Quotation" })
    await product.getByLabel("Nama Produk Request *").fill(item.name)
    await product.getByRole("button", { name: "Salin ke Offer" }).click()
    await product.getByLabel("Jumlah Produk *").fill("2")
    await product.getByRole("button", { name: "Simpan Data" }).click()
    await expect(product).toBeHidden()
    await expect(page.getByRole("button", { name: /^Hapus produk \d+$/ })).toHaveCount(1)
    await expect(page.getByText(item.name, { exact: true }).first()).toBeVisible()

    // The search and its only retry fail.
    await page.route("**/api/v1/items/search**", (route) =>
      route.fulfill({ status: 502, contentType: "application/problem+json", body: "{}" }),
    )
    await page.getByRole("button", { name: "Tambah Produk" }).click()
    await product.getByLabel("Nama Produk Offer *").fill(`${item.name} lain`)
    await expect(
      page.getByRole("alert").filter({ hasText: "Gagal memuat katalog produk." }),
    ).toBeVisible()
    await page.unroute("**/api/v1/items/search**")
    await page.getByRole("button", { name: "Coba Lagi" }).click()
    await expect(page.getByText("Gagal memuat katalog produk.")).toHaveCount(0)
    // Escape closes suggestions, not the dialog.
    await product.getByLabel("Nama Produk Offer *").press("Escape")
    await expect(product).toBeVisible()
    await product.getByRole("button", { name: "Batal" }).click()

    await expect(page.getByRole("heading", { name: "Pilih Produk" })).toBeVisible()
    await expect(page.getByRole("button", { name: /^Hapus produk \d+$/ })).toHaveCount(1)
    await expect(page.getByText(item.name, { exact: true }).first()).toBeVisible()
  })

  test("a failed client search stays on step 1 and keeps the lines", async ({ page, seed }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 75_000 })

    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Tambah Produk" }).click()
    const product = page.getByRole("dialog", { name: "Tambah Produk ke Quotation" })
    await product.getByLabel("Nama Produk Request *").fill(item.name)
    await product.getByRole("button", { name: "Salin ke Offer" }).click()
    await product.getByLabel("Jumlah Produk *").fill("2")
    await product.getByRole("button", { name: "Simpan Data" }).click()
    await expect(product).toBeHidden()
    await expect(page.getByRole("button", { name: /^Hapus produk \d+$/ })).toHaveCount(1)
    await expect(page.getByText(item.name, { exact: true }).first()).toBeVisible()

    // The search and its only retry fail.
    await page.route("**/api/v1/clients/search**", (route) =>
      route.fulfill({ status: 502, contentType: "application/problem+json", body: "{}" }),
    )
    await page.getByRole("button", { name: "Kembali" }).click()
    await page.getByLabel("Cari klien").fill(`${seed.prefix} lain`)
    await expect(
      page.getByRole("alert").filter({ hasText: "Gagal memuat daftar klien." }),
    ).toBeVisible()
    await page.unroute("**/api/v1/clients/search**")
    await page.getByRole("button", { name: "Coba Lagi" }).click()
    await expect(page.getByText("Gagal memuat daftar klien.")).toHaveCount(0)

    await page.getByLabel("Cari klien").fill("")
    await page.getByRole("button", { name: "Lanjut" }).click()
    await expect(page.getByRole("heading", { name: "Pilih Produk" })).toBeVisible()
    await expect(page.getByRole("button", { name: /^Hapus produk \d+$/ })).toHaveCount(1)
    await expect(page.getByText(item.name, { exact: true }).first()).toBeVisible()
  })
})

test.describe("quotation wizard import and requests", () => {
  test("an Excel/CSV import matches the catalog and keeps the rest as asked", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const cheap = await seed.vendor({ label: "Vendor Murah" })
    const active = await seed.vendor({ label: "Vendor Aktif" })
    const item = await seed.item({ vendor: active, cost: 90_000 })
    await seed.linkVendor(item, cheap, 50_000)
    await deactivate("vendor", cheap.id)
    // No shared words, no fuzzy match.
    const fresh = seed.unknownName("wkjh")
    const csv = [
      "No,Kode IMPA,Nama Produk,Jumlah,Satuan",
      `1,${item.impaCode},${item.name},3,PCS`,
      `2,,${fresh},2,PCS`,
    ].join("\n")

    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.locator('input[type="file"][accept=".csv,.xlsx"]').setInputFiles({
      name: "permintaan.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    })
    await expect(
      page.getByText(
        "Berhasil mengimpor 2 produk: 0 dari quotation sebelumnya, 1 cocok dengan katalog, 0 perlu dicek, " +
          "1 belum ada di katalog. Terisi otomatis: 0 produk. Perlu dilengkapi sebelum dikirim: 2 produk. " +
          "Produk yang belum ada di katalog tetap memakai nama dari berkas. Pilih atau buat produknya lewat tombol Ubah. " +
          "Tandai setiap produk Sudah Dicek sebelum quotation dikirim.",
      ),
    ).toBeVisible()
    await expectNotInCatalog(fresh)

    const main = page.locator("main")
    // Offer shows code apart from name.
    await expect(main.getByText(`IMPA ${item.impaCode}`, { exact: true }).first()).toBeVisible()
    await expect(main).toContainText(fresh)
    // Inactive cheaper vendor never prices.
    await expect(main).toContainText(active.name)
    await expect(main).not.toContainText(cheap.name)
    await expect(main).toContainText("Rp90.000")
  })

  // Coded rows match by exact code only.
  test("an import matches a coded row by its exact code only", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const newCode = await uniqueImpa()
    const csv = [
      "No,Kode IMPA,Nama Produk,Jumlah,Satuan",
      `1,IMPA ${item.impaCode},nama lain dari klien,1,PCS`,
      `2,${newCode},${item.name},2,PCS`,
      `3,,${item.name},3,PCS`,
    ].join("\n")

    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.locator('input[type="file"][accept=".csv,.xlsx"]').setInputFiles({
      name: "permintaan.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    })
    await expect(
      page.getByText(
        "Berhasil mengimpor 3 produk: 0 dari quotation sebelumnya, 2 cocok dengan katalog, 0 perlu dicek, " +
          "1 belum ada di katalog. Terisi otomatis: 0 produk. Perlu dilengkapi sebelum dikirim: 3 produk. " +
          "Produk yang belum ada di katalog tetap memakai nama dari berkas. Pilih atau buat produknya lewat tombol Ubah. " +
          "Tandai setiap produk Sudah Dicek sebelum quotation dikirim.",
      ),
    ).toBeVisible()
    // Unknown code adds nothing.
    const created = await api<{ impaCode?: string }[]>("GET", `/items?q=${newCode}`)
    expect(created.map((c) => c.impaCode)).toEqual([])

    const main = page.locator("main")
    await expect(main.getByText(`IMPA ${item.impaCode}`, { exact: true })).toHaveCount(3)
    // Only the request has it.
    await expect(main.getByText(`IMPA ${newCode}`, { exact: true })).toHaveCount(1)
    await expect(main.getByText("nama lain dari klien", { exact: true })).toBeVisible()
    // Third request and empty offer.
    await expect(main.getByText("IMPA -", { exact: true })).toHaveCount(2)
  })

  // API skips merged banner rows.
  test("an Excel RFQ with merged rows imports only its products", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const fresh = seed.unknownName("xlsq")
    const file = xlsx({
      rows: [
        ["PERMINTAAN KAPAL MV SINAR BAHARI"],
        ["No", "Produk", null, "Jumlah", "Satuan"],
        [null, "Kode IMPA", "Nama"],
        ["DECK STORES"],
        [1, item.impaCode, item.name, 3, "PCS"],
        [2, null, fresh, 2, "PCS"],
      ],
      merges: ["A1:E1", "B2:C2", "A2:A3", "D2:D3", "E2:E3", "A4:E4"],
    })

    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    const input = page.locator('input[type="file"][accept=".csv,.xlsx"]')
    await input.setInputFiles({
      name: "permintaan.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: file,
    })
    await expect(
      page.getByText(
        "Berhasil mengimpor 2 produk: 0 dari quotation sebelumnya, 1 cocok dengan katalog, 0 perlu dicek, " +
          "1 belum ada di katalog. Terisi otomatis: 0 produk. Perlu dilengkapi sebelum dikirim: 2 produk. " +
          "Produk yang belum ada di katalog tetap memakai nama dari berkas. Pilih atau buat produknya lewat tombol Ubah. " +
          "Tandai setiap produk Sudah Dicek sebelum quotation dikirim.",
      ),
    ).toBeVisible()
    await expectNotInCatalog(fresh)
    const main = page.locator("main")
    // Offer shows code apart from name.
    await expect(main.getByText(`IMPA ${item.impaCode}`, { exact: true }).first()).toBeVisible()
    await expect(main).toContainText(fresh)
    await expect(main).not.toContainText("DECK STORES")

    // Unreadable file shows Indonesian reason.
    await input.setInputFiles({
      name: "rusak.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from("bukan workbook"),
    })
    await expect(page.getByText(/Gagal membaca berkas: Format berkas tidak didukung/)).toBeVisible()

    // Too many products refused before matching.
    await input.setInputFiles({
      name: "besar.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(`Nama,Jumlah\n${"Baut,2\n".repeat(501)}`),
    })
    await expect(
      page.getByText(
        "Gagal membaca berkas: Berkas berisi 501 baris produk, padahal paling banyak 500 per unggahan. Bagi berkas lalu unggah ulang.",
      ),
    ).toBeVisible()
  })

  // Lines start from the last deal.
  test("an Excel RFQ fills lines from the last deal and sends once complete", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 100_000 })
    const deal = await seed.quotation({ client, lines: [{ item, qty: 1, price: 150_000 }] })
    await seed.send(deal.id)
    const fresh = seed.unknownName("baru")
    const file = xlsx({
      rows: [
        ["No", "Kode IMPA", "Nama", "Jumlah", "Satuan"],
        [1, item.impaCode, item.name, 3, "PCS"],
        [2, null, fresh, 2, "GLN"],
      ],
    })

    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.locator('input[type="file"][accept=".csv,.xlsx"]').setInputFiles({
      name: "permintaan.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: file,
    })
    await expect(
      page.getByText(
        "Berhasil mengimpor 2 produk: 1 dari quotation sebelumnya, 0 cocok dengan katalog, 0 perlu dicek, " +
          "1 belum ada di katalog. Terisi otomatis: 1 produk. Perlu dilengkapi sebelum dikirim: 1 produk. " +
          "Ada 1 produk yang satuannya belum dikenal. Pilih satuannya lewat tombol Ubah. " +
          "Produk yang belum ada di katalog tetap memakai nama dari berkas. Pilih atau buat produknya lewat tombol Ubah. " +
          "Tandai setiap produk Sudah Dicek sebelum quotation dikirim.",
      ),
    ).toBeVisible()
    await expectNotInCatalog(fresh)

    const main = page.locator("main")
    await expect(main).toContainText(vendor.name)
    await expect(main).toContainText("Rp100.000")
    await expect(main).toContainText("Rp150.000")
    await expect(main).toContainText("Belum lengkap: produk, vendor, harga beli, harga jual")
    await expect(
      page.getByRole("alert").filter({ hasText: 'Satuan "GLN" tidak dikenal.' }),
    ).toBeVisible()

    // A draft needs a known unit.
    await page.getByRole("button", { name: "Ubah produk 2" }).click()
    const product = page.getByRole("dialog", { name: "Ubah Produk Quotation" })
    // Opening looks the request up.
    await expect(
      product.getByText("Produk request belum ada di katalog.", { exact: false }),
    ).toBeVisible()
    await product.getByRole("combobox", { name: "Satuan *" }).click()
    await page.getByRole("option", { name: /^PCS/ }).click()
    await product.getByRole("button", { name: "Simpan Perubahan" }).click()
    await expect(product).toBeHidden()
    await expect(page.getByText('Satuan "GLN" tidak dikenal.')).toHaveCount(0)
    await page.getByRole("button", { name: "Tidak Ditawarkan produk 2" }).click()
    await expect(main).toContainText("Tidak ditawarkan ke klien.")
    // Each imported line needs checking.
    await expect(main.getByText("Belum dicek", { exact: true })).toHaveCount(2)
    for (const line of [1, 2]) {
      await page.getByRole("checkbox", { name: `Sudah Dicek produk ${line}` }).check()
    }
    await expect(main.getByText("Belum dicek", { exact: true })).toHaveCount(0)

    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByLabel("Waktu Pengiriman (Hari) *").fill("7")
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByLabel("Syarat Pembayaran *").fill("30")
    await page.getByLabel("Masa Berlaku (Hari) *").fill("14")
    await page.getByRole("button", { name: "Buat Quotation" }).click()
    await expect(page).toHaveURL(/\/quotations$/)
    await page.getByPlaceholder("Cari nomor quotation atau klien...").fill(seed.prefix)
    const rows = page.getByRole("row", { name: new RegExp(client.name) })
    await expect(rows).toHaveCount(2)
    const created = await seed.adoptNewestQuotation(client)

    await page.goto(`/quotations/${created}`)
    await expect(page.getByText("Tidak Ditawarkan", { exact: true })).toBeVisible()
    const menu = await openStatusMenu(page, "Draf")
    await menu.getByRole("menuitem", { name: "Dikirim" }).click()
    await page
      .getByRole("dialog", { name: "Ubah Status ke Dikirim" })
      .getByRole("button", { name: "Simpan Status" })
      .click()
    await expectStatus(page, "Dikirim")
    const sent = await seed.getQuotation(created)
    const [offered, notOffered] = sent.items.filter((l) => l.itemType === "product")
    expect([offered.vendorName, offered.costPrice, offered.sellingPrice]).toEqual([
      vendor.name,
      "100000.00",
      "150000.00",
    ])
    expect([notOffered.isAvailable, notOffered.sellingPrice]).toEqual([false, "0.00"])
  })

  // Ship RFQ, upload to PO.
  test("a client's RFQ in its own words runs to a PO and its next RFQ reuses the offer", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const brand = `SKF${seed.prefix.replace(/\d/g, (d) => "QRSTUVWXYZ"[Number(d)])}`
    const part = randomInt(10000, 90000)
    const stocked = await seed.item({
      vendor,
      cost: 80_000,
      name: `BALL BEARING ${part} ZZ ${brand}`,
    })
    const deal = await seed.quotation({
      client,
      lines: [{ item: stocked, qty: 1, price: 120_000 }],
    })
    await seed.send(deal.id)
    // Cells keep client line breaks.
    const asked = (p: number) =>
      `Series 6200ZZ\nBALL BEARING SINGLE ROW, DEEP GROOVE NO.${p}ZZ C3\nBEARING ${brand} ${p}ZZ C3`
    // A single line, no header.
    const named = (p: number) =>
      `BALL BEARING SINGLE ROW, DEEP GROOVE NO.${p}ZZ C3 BEARING ${brand} ${p}ZZ C3`
    // Resembles nothing in catalog.
    const unknown = [randomWord(), randomWord()].join(" ")
    const rfq = [
      [1, null, asked(part), 2, "PCS"],
      [2, null, asked(part + 1), 1, "PCS"],
      [3, null, asked(part + 1), 3, "PCS"],
      [4, null, unknown, 1, "PCS"],
    ]
    const upload = (rows: (string | number | null)[][]) =>
      page.locator('input[type="file"][accept=".csv,.xlsx"]').setInputFiles({
        name: "permintaan.xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        buffer: xlsx({ rows: [["No", "Kode IMPA", "Nama", "Jumlah", "Satuan"], ...rows] }),
      })

    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await upload(rfq)
    // Nothing new reaches the catalog.
    await expect(
      page.getByText(
        "Berhasil mengimpor 4 produk: 0 dari quotation sebelumnya, 0 cocok dengan katalog, " +
          "1 perlu dicek, 3 belum ada di katalog. Terisi otomatis: 1 produk. Perlu dilengkapi sebelum dikirim: 3 produk. " +
          "Produk yang belum ada di katalog tetap memakai nama dari berkas. Pilih atau buat produknya lewat tombol Ubah. " +
          "Tandai setiap produk Sudah Dicek sebelum quotation dikirim.",
      ),
    ).toBeVisible()
    await expect(page.getByText("Ada 1 produk yang perlu dicek sebelum dikirim.")).toBeVisible()
    // Flags C3, never the header.
    await expect(
      page.getByText(
        `ditawarkan ${stocked.name}. Kode C3 di request tidak ada di nama offer. Periksa lagi sebelum dikirim.`,
      ),
    ).toBeVisible()
    for (const name of [named(part + 1), unknown]) await expectNotInCatalog(name)
    const main = page.locator("main")
    await expect(main).toContainText(vendor.name)
    await expect(main).toContainText("Rp80.000")
    await expect(main).toContainText("Rp120.000")

    // Create, reuse, then price each.
    for (const [line, name] of [
      [2, named(part + 1)],
      [3, named(part + 1)],
      [4, unknown],
    ] as const) {
      await page.getByRole("button", { name: `Ubah produk ${line}` }).click()
      const product = page.getByRole("dialog", { name: "Ubah Produk Quotation" })
      const offer = product.getByLabel("Nama Produk Offer *")
      if (line === 3) {
        // Opening finds what line 2 made.
        await expect(product.getByText(/^Angka 6200 di request tidak ada/)).toBeVisible()
        await expect(product.getByRole("button", { name: "Buat Produk Baru" })).toHaveCount(0)
      } else {
        // Opening looks the request up.
        await expect(
          product.getByText("Produk request belum ada di katalog.", { exact: false }),
        ).toBeVisible()
        await product.getByRole("button", { name: "Buat Produk Baru" }).click()
        const create = page.getByRole("dialog", { name: "Tambah Produk Baru" })
        // The import's name, header dropped.
        await expect(create.getByLabel("Nama Produk *")).toHaveValue(name)
        await create.getByRole("button", { name: "Tambahkan" }).click()
        await expect(create).toBeHidden()
        await seed.adopt("item", name)
      }
      await expect(offer).toHaveValue(name)
      await product.getByLabel("Nama Vendor *").click()
      await product.getByLabel("Nama Vendor *").fill(vendor.name)
      await page.getByRole("option", { name: new RegExp(vendor.name) }).click()
      await product.getByLabel("Harga Beli Satuan *").fill("30000")
      await product.getByLabel("Harga Jual Satuan *").fill("45000")
      await product.getByRole("button", { name: "Simpan Perubahan" }).click()
      // First price needs no confirm.
      await expect(product).toBeHidden()
    }
    await expect(main).not.toContainText("Belum lengkap")
    for (const line of [1, 2, 3, 4]) {
      await page.getByRole("checkbox", { name: `Sudah Dicek produk ${line}` }).check()
    }
    await expect(main.getByText("Belum dicek", { exact: true })).toHaveCount(0)

    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByLabel("Waktu Pengiriman (Hari) *").fill("7")
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByLabel("Syarat Pembayaran *").fill("30")
    await page.getByLabel("Masa Berlaku (Hari) *").fill("14")
    await page.getByRole("button", { name: "Buat Quotation" }).click()
    await expect(page).toHaveURL(/\/quotations$/)
    const created = await seed.adoptNewestQuotation(client)

    await page.goto(`/quotations/${created}`)
    let menu = await openStatusMenu(page, "Draf")
    await menu.getByRole("menuitem", { name: "Dikirim" }).click()
    await page
      .getByRole("dialog", { name: "Ubah Status ke Dikirim" })
      .getByRole("button", { name: "Simpan Status" })
      .click()
    await expectStatus(page, "Dikirim")
    menu = await openStatusMenu(page, "Dikirim")
    await menu.getByRole("menuitem", { name: "Disetujui" }).click()
    await page
      .getByRole("dialog", { name: "Ubah Status ke Disetujui" })
      .getByRole("button", { name: "Setujui" })
      .click()
    await expect(page.getByText("PO sudah dibuat")).toBeVisible()

    // PO orders the offer.
    const po = await seed.poByQuotation(created)
    const ordered = (
      await api<{ itemType: string; itemName: string; vendorName?: string }[]>(
        "GET",
        `/purchase-orders/${po.id}/items`,
      )
    ).filter((l) => l.itemType === "product")
    expect(ordered.map((l) => [l.itemName, l.vendorName])).toEqual([
      [stocked.name, vendor.name],
      [named(part + 1), vendor.name],
      [named(part + 1), vendor.name],
      [unknown, vendor.name],
    ])
    await page.goto(`/purchase-orders/${created}`)
    for (const name of [stocked.name, unknown]) {
      await expect(page.locator("main").getByText(name, { exact: true }).first()).toBeVisible()
    }

    // Next RFQ reuses offers.
    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await upload([...rfq].reverse())
    await expect(
      page.getByText(
        "Berhasil mengimpor 4 produk: 4 dari quotation sebelumnya, 0 cocok dengan katalog, 0 perlu dicek, " +
          "0 belum ada di katalog. Semua terisi otomatis. " +
          "Tandai setiap produk Sudah Dicek sebelum quotation dikirim.",
      ),
    ).toBeVisible()
  })

  test("a send confirmed after the product was renamed is refused and shows the new name", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const item = await seed.item({ vendor: await seed.vendor(), cost: 50_000 })
    const q = await seed.quotation({ client, lines: [{ item, qty: 2, price: 75_000 }] })
    const renamed = seed.name("Produk Ganti Nama")
    await page.goto(`/quotations/${q.id}`)
    const confirm = page
      .getByRole("dialog", { name: "Ubah Status ke Dikirim" })
      .getByRole("button", { name: "Simpan Status" })
    let menu = await openStatusMenu(page, "Draf")
    await menu.getByRole("menuitem", { name: "Dikirim" }).click()
    await expect(confirm).toBeVisible()
    await api("POST", `/items/${item.id}/rename`, { name: renamed })
    await confirm.click()

    await expect(
      page.getByText(
        "Quotation sudah diubah pengguna lain. Data terbaru sudah dimuat, periksa lalu coba lagi.",
      ),
    ).toBeVisible()
    await expect(confirm).toBeHidden()
    await expect(page.locator("main").getByText(renamed)).toBeVisible()
    await expectStatus(page, "Draf")

    menu = await openStatusMenu(page, "Draf")
    await menu.getByRole("menuitem", { name: "Dikirim" }).click()
    await confirm.click()
    await expectStatus(page, "Dikirim")
    const line = (await seed.getQuotation(q.id)).items.find((l) => l.itemType === "product")
    expect(line?.offeredName).toBe(renamed)
  })

  // An unfinished line blocks sending.
  test("a draft with an unpriced line is refused on send", async ({ page, seed }) => {
    const client = await seed.client()
    const q = await seed.quotation({
      client,
      lines: [{ freeText: seed.name("Permintaan bebas"), qty: 1, price: 0 }],
    })
    await page.goto(`/quotations/${q.id}`)
    const menu = await openStatusMenu(page, "Draf")
    await menu.getByRole("menuitem", { name: "Dikirim" }).click()
    await page
      .getByRole("dialog", { name: "Ubah Status ke Dikirim" })
      .getByRole("button", { name: "Simpan Status" })
      .click()
    await expect(
      page.getByText(
        "Ada 1 baris produk belum lengkap. Isi produk, satuan, vendor, harga beli, dan harga jual sebelum quotation dikirim.",
      ),
    ).toBeVisible()
    await page
      .getByRole("dialog", { name: "Ubah Status ke Dikirim" })
      .getByRole("button", { name: "Batal" })
      .click()
    await expectStatus(page, "Draf")
    // Page names the line and opens editor.
    const notice = page.getByRole("status").filter({ hasText: "Ada 1 produk belum lengkap." })
    await expect(notice).toBeVisible()
    await expect(notice).toContainText(/Produk 1 \(.+\): produk, .*vendor, harga beli, harga jual/)
    const [line] = (await seed.getQuotation(q.id)).items.filter((l) => l.itemType === "product")
    await notice.getByRole("button", { name: "Lengkapi produk 1" }).click()
    await expect(page).toHaveURL(new RegExp(`/quotations/${q.id}/edit\\?step=2&line=${line.id}$`))
    await expect(page.getByRole("dialog", { name: "Ubah Produk Quotation" })).toBeVisible()
  })

  // Any active vendor is searchable.
  test("a product picked by hand starts from its recommendation", async ({ page, seed }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const other = await seed.vendor({ label: "Vendor Lain" })
    const item = await seed.item({ vendor, cost: 80_000 })
    const deal = await seed.quotation({ client, lines: [{ item, qty: 1, price: 125_000 }] })
    await seed.send(deal.id)

    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Tambah Produk" }).click()
    const product = page.getByRole("dialog", { name: "Tambah Produk ke Quotation" })
    await product.getByLabel("Nama Produk Request *").fill(item.name)
    await product.getByLabel("Nama Produk Offer *").fill(item.name)
    await page.getByRole("option", { name: item.name }).click()
    await expect(product.getByLabel("Nama Vendor *")).toHaveValue(vendor.name)
    await expect(product.getByLabel("Harga Beli Satuan *")).toHaveValue("80.000")
    await expect(product.getByLabel("Harga Jual Satuan *")).toHaveValue("125.000")

    await product.getByLabel("Jumlah Produk *").fill("2")
    await product.getByLabel("Nama Vendor *").fill(other.name)
    await expect(page.getByRole("option", { name: new RegExp(other.name) })).toBeVisible()
  })

  test("a draft's client requests are added, reviewed and removed", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 10_000 }] })
    const text = `${seed.prefix} tali tambang 12mm`

    await page.goto(`/quotations/${q.id}/edit`)
    await page.getByRole("button", { name: "Lanjut" }).click()
    const expand = page.getByRole("button", { name: "Tampilkan" })
    if (await expand.isVisible()) await expand.click()
    await page.getByRole("button", { name: "+ Tambah Permintaan" }).click()
    await page.getByLabel("Deskripsi permintaan").fill(text)
    await page.getByLabel("Kode IMPA", { exact: true }).last().fill("210101")
    await page.getByLabel("Jumlah diminta").fill("4")
    await page.getByLabel("Satuan diminta").fill("MTR")
    await page.getByRole("button", { name: "Simpan", exact: true }).first().click()

    const row = page.getByRole("row", { name: new RegExp(text) })
    await expect(row).toBeVisible()
    await row.getByRole("combobox").selectOption({ label: "Tidak Tersedia" })
    await expect
      .poll(async () =>
        (await api<Request[]>("GET", `/quotations/${q.id}/requests`)).map((r) => [
          r.requestText,
          r.matchStatus,
        ]),
      )
      .toEqual([[text, "unavailable"]])

    await row.getByRole("button", { name: "Hapus" }).click()
    await page
      .getByRole("dialog", { name: "Hapus Permintaan Ini?" })
      .getByRole("button", { name: "Hapus Permintaan" })
      .click()
    await expect(row).toHaveCount(0)
    expect(await api<Request[]>("GET", `/quotations/${q.id}/requests`)).toEqual([])
  })
})

test.describe("quotation status", () => {
  test("a draft is edited, sent, and then loses the edit button", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({
      client,
      lines: [{ item, qty: 2, price: 120_000, cost: 90_000 }],
      notes: "Kirim sebelum akhir bulan",
      vesselName: "MV Sinar Bahari",
      clientRefNo: "RFQ-LAMA",
    })

    await page.goto(`/quotations/${q.id}`)
    await expectStatus(page, "Draf")
    await expect(page.getByText("Kirim quotation ke klien sebelum")).toBeVisible()
    // Quotation card reads the client.
    const card = page.getByRole("heading", { name: "Ringkasan Klien" }).locator("xpath=..")
    await expect(card.getByRole("link", { name: client.name })).toHaveAttribute(
      "href",
      `/clients/${client.id}`,
    )
    await expect(card).toContainText("0123456789012345")
    await expect(card).toContainText(client.contactEmail ?? "")
    await page.getByRole("button", { name: "Ubah", exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/quotations/${q.id}/edit$`))
    for (let step = 0; step < 3; step++) {
      await page.getByRole("button", { name: "Lanjut" }).click()
    }
    // Editor summary reads the client too.
    const summary = page.getByRole("heading", { name: "Ringkasan Klien" }).locator("xpath=..")
    await expect(summary).toContainText("0123456789012345")
    await expect(summary).toContainText("Jl. Pelabuhan Raya No. 12, Tanjung Priok, Jakarta Utara")
    await expect(summary).toContainText(client.contactEmail ?? "")
    // Header owns the client reference.
    const ref = page.getByLabel("No. Referensi Klien")
    await expect(ref).toHaveValue("RFQ-LAMA")
    await ref.fill("RFQ-BARU")
    await page.getByRole("button", { name: "Simpan" }).click()
    await expect(page).toHaveURL(new RegExp(`/quotations/${q.id}$`))
    // Save keeps hidden fields.
    await expect
      .poll(async () => {
        const saved = await seed.getQuotation(q.id)
        return [saved.vesselName, saved.notes, saved.clientRefNo]
      })
      .toEqual(["MV Sinar Bahari", "Kirim sebelum akhir bulan", "RFQ-BARU"])

    const menu = await openStatusMenu(page, "Draf")
    await expect(menu.getByRole("menuitem")).toHaveText(["Dikirim"])
    await menu.getByRole("menuitem", { name: "Dikirim" }).click()
    const dialog = page.getByRole("dialog", { name: "Ubah Status ke Dikirim" })
    await dialog.getByRole("button", { name: "Simpan Status" }).click()
    await expect(dialog).toBeHidden()

    await expectStatus(page, "Dikirim")
    // Sent quotations are revised, not edited.
    await expect(page.getByRole("button", { name: "Ubah", exact: true })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Buat Revisi" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Batalkan", exact: true })).toBeVisible()
    const next = await openStatusMenu(page, "Dikirim")
    await expect(next.getByRole("menuitem")).toHaveText(["Disetujui", "Ditolak"])

    await page.goto(`/quotations/${q.id}/edit`)
    await expect(page.getByText("Quotation Tidak Dapat Diubah")).toBeVisible()
    await expect(page.getByText("Gunakan Buat Revisi di halaman detail")).toBeVisible()
  })

  test("the summary and the detail show the picked contact's own channels", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 100_000 })
    const second = `${seed.prefix} Narahubung Kedua`
    await seed.contact(client, second)
    const [picked] = (
      await api<{ name: string; email: string; phone: string }[]>(
        "GET",
        `/clients/${client.id}/contacts`,
      )
    ).filter((c) => c.name === second)

    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    // Row names the client, not contact.
    const row = page.getByRole("button", { name: new RegExp(client.name) })
    await expect(row).not.toContainText("Narahubung")
    await row.click()
    await page.getByRole("button", { name: new RegExp(`^${second}`) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()

    await page.getByRole("button", { name: "Tambah Produk" }).click()
    const product = page.getByRole("dialog", { name: "Tambah Produk ke Quotation" })
    await product.getByLabel("Nama Produk Request *").fill(item.name)
    await product.getByRole("button", { name: "Salin ke Offer" }).click()
    await product.getByLabel("Jumlah Produk *").fill("1")
    await product.getByRole("button", { name: "Simpan Data" }).click()
    await expect(product).toBeHidden()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()

    const card = page.getByRole("heading", { name: "Ringkasan Klien" }).locator("xpath=..")
    await expect(card).toContainText(second)
    await expect(card).toContainText(picked.email)
    await expect(card).toContainText(picked.phone)
    await expect(card).not.toContainText(client.contactEmail ?? "-")
    await page.getByLabel("Syarat Pembayaran *").fill("30")
    await page.getByLabel("Masa Berlaku (Hari) *").fill("14")
    await page.getByRole("button", { name: "Buat Quotation" }).click()

    await expect(page).toHaveURL(/\/quotations$/)
    await page.getByPlaceholder("Cari nomor quotation atau klien...").fill(seed.prefix)
    const link = page
      .getByRole("row", { name: new RegExp(client.name) })
      .getByRole("link")
      .first()
    seed.track("quotation", idFrom(await link.getAttribute("href")))
    await link.click()
    const detail = page.getByRole("heading", { name: "Ringkasan Klien" }).locator("xpath=..")
    await expect(detail).toContainText(second)
    await expect(detail).toContainText(picked.email)
    await expect(detail).not.toContainText(client.contactEmail ?? "-")
  })

  test("a picked contact with no email or phone is completed on step 1", async ({ page, seed }) => {
    const client = await seed.client()
    const name = `${seed.prefix} Tanpa Kontak`
    const id = insertUnreachableContact(client.id, name)

    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    const contact = page.getByRole("button", { name: new RegExp(`^${name}`) })
    await expect(contact).toContainText("Belum ada email atau nomor telepon")
    await contact.click()
    await expect(page.getByText(`${name} belum bisa dihubungi.`)).toBeVisible()
    await expect(page.getByRole("button", { name: "Lanjut" })).toBeDisabled()

    await page.getByLabel("Nomor Telepon").fill("81355500099")
    await page.getByRole("button", { name: "Simpan Narahubung" }).click()
    await expect(contact).toContainText("81355500099")
    await expect(page.getByRole("button", { name: "Lanjut" })).toBeEnabled()
    const [saved] = (
      await api<{ id: number; phone?: string }[]>("GET", `/clients/${client.id}/contacts`)
    ).filter((c) => c.id === id)
    expect(saved.phone).toBe("81355500099")
  })

  test("the editor switches a draft to another contact", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const second = `${seed.prefix} Narahubung Kedua`
    const secondId = await seed.contact(client, second)
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 25_000 }] })

    await page.goto(`/quotations/${q.id}/edit`)
    await expect(page.getByRole("button", { name: "Ganti Klien" })).toBeVisible()
    await page.getByRole("button", { name: new RegExp(`^${second}`) }).click()
    await expect(page.getByRole("button", { name: new RegExp(`^${second}`) })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    for (let step = 0; step < 3; step++) {
      await page.getByRole("button", { name: "Lanjut" }).click()
    }
    await page.getByRole("button", { name: "Simpan" }).click()
    await expect(page).toHaveURL(new RegExp(`/quotations/${q.id}$`))
    await expect.poll(async () => (await seed.getQuotation(q.id)).contactId).toBe(secondId)
    const card = page.getByRole("heading", { name: "Ringkasan Klien" }).locator("xpath=..")
    await expect(card).toContainText(second)
  })

  test("the editor moves a draft to a sister company with its contact", async ({ page, seed }) => {
    const client = await seed.client()
    const sister = await seed.client({ label: "Klien Saudara" })
    const sari = `${seed.prefix} Ibu Sari`
    const sariId = await seed.contact(sister, sari)
    const item = await seed.item()
    const ref = `${seed.prefix}-RFQ-7`
    const q = await seed.quotation({
      client,
      clientRefNo: ref,
      lines: [{ item, qty: 2, price: 40_000 }],
    })

    await page.goto(`/quotations/${q.id}/edit`)
    await page.getByRole("button", { name: "Ganti Klien" }).click()
    const dialog = page.getByRole("dialog", { name: "Ganti Klien" })
    await expect(dialog.getByRole("button", { name: "Simpan Klien" })).toBeDisabled()
    await dialog.getByRole("textbox", { name: "Cari klien" }).fill(sister.name)
    await dialog.getByRole("button").filter({ hasText: sister.name }).click()
    await dialog.getByRole("button").filter({ hasText: sari }).click()
    await dialog.getByRole("button", { name: "Simpan Klien" }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole("button").filter({ hasText: sister.name })).toBeVisible()
    await expect(page.getByRole("button").filter({ hasText: sari })).toHaveAttribute(
      "aria-pressed",
      "true",
    )

    const saved = await seed.getQuotation(q.id)
    expect(saved).toMatchObject({
      companyClientId: sister.id,
      companyClientName: sister.name,
      contactId: sariId,
      clientRefNo: ref,
      grandTotal: q.grandTotal,
    })
    await page.goto(`/quotations/${q.id}`)
    await expect(
      page.getByText(`Klien diganti dari ${client.name} menjadi ${sister.name}`),
    ).toBeVisible()
    const card = page.getByRole("heading", { name: "Ringkasan Klien" }).locator("xpath=..")
    await expect(card.getByRole("link", { name: sister.name })).toHaveAttribute(
      "href",
      `/clients/${sister.id}`,
    )
    await expect(card).toContainText(sari)
  })

  test("a sent quotation keeps its client and points to a revision", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 30_000 }] })
    await seed.send(q.id)

    await page.goto(`/quotations/${q.id}`)
    const card = page.getByRole("heading", { name: "Ringkasan Klien" }).locator("xpath=..")
    await expect(card).toContainText(
      "Klien tidak dapat diganti setelah quotation dikirim. Buat revisi lalu ganti kliennya di draf revisi.",
    )
    await expect(card.getByRole("button", { name: "Ganti Klien" })).toHaveCount(0)

    // The revision's draft can move.
    const draft = await seed.revise(q.id)
    await page.goto(`/quotations/${draft}/edit`)
    await expect(page.getByRole("button", { name: "Ganti Klien" })).toBeVisible()
  })

  test("a move picked from the menu hands focus back to the badge", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 50_000 }] })
    await seed.send(q.id)
    await page.goto(`/quotations/${q.id}`)
    const badge = page.getByRole("button", { name: "Status Dikirim, ubah status" })

    // Pointer pick, then Batal
    const menu = await openStatusMenu(page, "Dikirim")
    await menu.getByRole("menuitem", { name: "Ditolak" }).click()
    const dialog = page.getByRole("dialog", { name: "Ubah Status ke Ditolak" })
    await dialog.getByRole("button", { name: "Batal" }).click()
    await expect(dialog).toBeHidden()
    await expect(badge).toBeFocused()

    // Keyboard pick, then Escape
    await page.keyboard.press("ArrowDown")
    // Wait for focus before Enter.
    await expect(page.getByRole("menuitem", { name: "Disetujui" })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(page.getByRole("dialog", { name: "Ubah Status ke Disetujui" })).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(badge).toBeFocused()
  })

  test("the rejected move waits for a reason and is final", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 50_000 }] })
    await seed.send(q.id)
    const reason = `${seed.prefix} harga di atas anggaran klien`

    await page.goto(`/quotations/${q.id}`)
    const menu = await openStatusMenu(page, "Dikirim")
    await menu.getByRole("menuitem", { name: "Ditolak" }).click()
    const dialog = page.getByRole("dialog", { name: "Ubah Status ke Ditolak" })
    const submit = dialog.getByRole("button", { name: "Simpan Status" })
    await expect(submit).toBeDisabled()
    await dialog.getByLabel(/Alasan/).fill("   ")
    await expect(submit).toBeDisabled()
    await dialog.getByLabel(/Alasan/).fill(reason)
    await submit.click()
    await expect(dialog).toBeHidden()

    await expect(page.getByRole("button", { name: "Status Ditolak", exact: true })).toBeDisabled()
    await expect(page.getByText("Status akhir. Status tidak dapat diubah lagi.")).toBeVisible()
    await expect(page.getByRole("button", { name: "Buat Revisi" })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Batalkan", exact: true })).toHaveCount(0)
    await expect(page.getByText(reason)).toBeVisible()
    expect((await seed.getQuotation(q.id)).status).toBe("rejected")
  })

  test("cancelling withdraws a draft and the list still renders it", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 3, price: 20_000 }] })

    await page.goto(`/quotations/${q.id}`)
    await page.getByRole("button", { name: "Batalkan", exact: true }).click()
    const dialog = page.getByRole("dialog", { name: "Batalkan Quotation" })
    const submit = dialog.getByRole("button", { name: "Batalkan Quotation" })
    await expect(submit).toBeDisabled()
    await dialog.getByLabel(/Alasan/).fill("Klien menunda pengadaan")
    await submit.click()
    await expect(dialog).toBeHidden()

    await expect(
      page.getByRole("button", { name: "Status Dibatalkan", exact: true }),
    ).toBeDisabled()
    await expect(page.getByRole("button", { name: "Ubah", exact: true })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Batalkan", exact: true })).toHaveCount(0)

    // Cancelled rows once crashed the list.
    await page
      .getByRole("navigation")
      .getByRole("link", { name: "Quotations", exact: true })
      .click()
    await page.getByPlaceholder("Cari nomor quotation atau klien...").fill(seed.prefix)
    await expect(page.getByRole("row", { name: new RegExp(q.quotationNo) })).toContainText(
      "Dibatalkan",
    )
  })

  test("revising opens a revision draft and freezes the original", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 5, price: 40_000 }] })
    await seed.send(q.id)

    await page.goto(`/quotations/${q.id}`)
    await page.getByRole("button", { name: "Buat Revisi" }).click()
    const dialog = page.getByRole("dialog", { name: "Buat Revisi" })
    await dialog.getByLabel("Catatan revisi (opsional)").fill("Klien meminta harga baru")
    await dialog.getByRole("button", { name: "Buat Revisi" }).click()

    await expect(page).toHaveURL(/\/quotations\/\d+\/edit$/)
    await expect(page.getByRole("heading", { name: "Ubah Quotation" })).toBeVisible()
    const draftId = idFrom(page.url())
    seed.track("quotation", draftId)
    expect(draftId).not.toBe(q.id)
    const draft = await seed.getQuotation(draftId)
    expect(draft).toMatchObject({ status: "draft", version: 2 })
    expect(draft.quotationNo).toBe(`${q.quotationNo} Rev.1`)

    await page.goto(`/quotations/${q.id}`)
    await expectStatus(page, "Revisi")
    await expect(page.getByRole("button", { name: "Ubah", exact: true })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Buat Revisi" })).toHaveCount(0)
    const menu = await openStatusMenu(page, "Revisi")
    await expect(menu.getByRole("menuitem")).toHaveText(["Ditolak"])
    await page.keyboard.press("Escape")

    const revisions = page.getByRole("heading", { name: "Riwayat Revisi" }).locator("xpath=..")
    const newer = revisions.getByRole("link", { name: draft.quotationNo })
    await expect(newer).toHaveAttribute("href", `/quotations/${draftId}`)
    await newer.click()
    await expect(
      page.getByRole("heading", { name: `Quotation ${draft.quotationNo}` }),
    ).toBeVisible()
    await expect(page.getByRole("button", { name: "Ubah", exact: true })).toBeVisible()
  })

  test.describe("as the operational head", () => {
    test.use({ session: "operational" })

    // Only superadmin moves quotations.
    test("a sent quotation downloads but offers no move", async ({ page, seed }) => {
      const client = await seed.client()
      const item = await seed.item()
      const q = await seed.quotation({ client, lines: [{ item, qty: 2, price: 75_000 }] })
      await seed.send(q.id)
      await page.goto(`/quotations/${q.id}`)
      await expect(page.getByRole("button", { name: "Unduh PDF" })).toBeVisible()
      await expect(page.getByRole("button", { name: "Status Dikirim, ubah status" })).toHaveCount(0)
      await expect(page.getByRole("button", { name: "Buat Revisi" })).toHaveCount(0)
    })
  })

  test.describe("as superadmin", () => {
    test("accepting creates a PO the PO list shows without a reload", async ({ page, seed }) => {
      const client = await seed.client()
      const item = await seed.item()
      const q = await seed.quotation({ client, lines: [{ item, qty: 2, price: 75_000 }] })
      await seed.send(q.id)
      const nav = page.getByRole("navigation")
      const poSearch = page.getByPlaceholder("Cari nomor PO atau klien...")

      // Cache the PO list while empty.
      await page.goto("/purchase-orders")
      const searched = page.waitForResponse(
        (r) => r.url().includes("/purchase-orders?") && r.url().includes(seed.prefix),
      )
      await poSearch.fill(seed.prefix)
      await searched
      await expect(page.getByText(`Tidak ada hasil untuk "${seed.prefix}".`)).toBeVisible()

      await nav.getByRole("link", { name: "Quotations", exact: true }).click()
      await page.getByPlaceholder("Cari nomor quotation atau klien...").fill(seed.prefix)
      await page.getByRole("link", { name: q.quotationNo }).click()
      const menu = await openStatusMenu(page, "Dikirim")
      await menu.getByRole("menuitem", { name: "Disetujui" }).click()
      const dialog = page.getByRole("dialog", { name: "Ubah Status ke Disetujui" })
      await expect(dialog).toContainText("langsung membuat PO")
      await dialog.getByRole("button", { name: "Setujui" }).click()
      await expect(
        page.getByRole("button", { name: "Status Disetujui", exact: true }),
      ).toBeDisabled()
      await expect(page.getByText("PO sudah dibuat")).toBeVisible()

      // PO shows on next visit.
      await nav.getByRole("link", { name: "Client POs", exact: true }).click()
      await poSearch.fill(seed.prefix)
      const row = page.getByRole("row", { name: new RegExp(client.name) })
      await expect(row).toHaveCount(1)
      await expect(row).toContainText("Pending")
      await expect(row.getByRole("link", { name: /^Q-/ })).toHaveAttribute(
        "href",
        `/quotations/${q.id}`,
      )
    })
  })
})

test.describe("quotation list", () => {
  // Imports keep their old number.
  test("an imported quotation is found and shown by its legacy number", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 30_000 }] })
    const legacy = `Q-26${seed.prefix}/GNS/X/2025`
    setQuotationLegacyNo(q.id, legacy)

    await page.goto("/quotations")
    await page.getByPlaceholder("Cari nomor quotation atau klien...").fill(legacy)
    await page.getByRole("link", { name: q.quotationNo }).click()
    await expect(page.getByText(`No. lama: ${legacy}`)).toBeVisible()
  })

  // Long tables turn from both ends.
  test("the detail turns product pages above and below the table", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const lines = Array.from({ length: 16 }, () => ({ item, qty: 1, price: 30_000 }))
    const q = await seed.quotation({ client, lines })
    await page.setViewportSize({ width: 320, height: 800 })
    await page.goto(`/quotations/${q.id}`)
    await page.getByRole("button", { name: "5 Baris", exact: true }).click()
    await page.getByRole("menuitemradio", { name: "15 Baris", exact: true }).click()

    const rows = page.getByRole("row").filter({ hasText: item.name })
    await expect(rows).toHaveCount(15)
    const top = page.getByRole("navigation", { name: "Halaman produk di atas tabel" })
    await top.getByRole("button", { name: "Halaman berikutnya" }).click()
    await expect(rows).toHaveCount(1)
    await expect(page.getByText("Menampilkan 16-16 dari 16 Produk")).toBeVisible()
    await page.getByRole("button", { name: "1", exact: true }).last().click()
    await expect(top.getByRole("button", { name: "1", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    )
    await expect(rows).toHaveCount(15)
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      const extra = await page.getByRole("main").evaluate((m) => m.scrollWidth - m.clientWidth)
      expect(extra).toBe(0)
    }
  })

  // Numbers carry their period.
  test("a search by month and year finds this month's numbers", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 30_000 }] })
    const day = wibDay()
    const year = day.slice(0, 4)
    const roman = ROMAN_MONTHS[Number(day.slice(5, 7)) - 1]
    expect(q.quotationNo).toMatch(new RegExp(`^Q-\\d{5,}/GNS/${roman}/${year}$`))

    await page.goto("/quotations")
    await page.getByRole("button", { name: /^\d+ Baris$/ }).click()
    await page.getByRole("menuitemradio", { name: "15 Baris", exact: true }).click()
    await page
      .getByPlaceholder("Cari nomor quotation atau klien...")
      .fill(` ${day.slice(5, 7)}/${year} `)
    // Server checks the period search, list paginates.
    const hits = await api<{ id: number }[]>(
      "GET",
      `/quotations?q=${encodeURIComponent(`${day.slice(5, 7)}/${year}`)}&limit=200`,
    )
    expect(hits.map((h) => h.id)).toContain(q.id)
    await expect(page.getByRole("link", { name: /^Q-\d{5,}\// }).first()).toBeVisible()
    // Only that month: I/2026 never lists II/2026.
    for (const no of await page.getByRole("link", { name: /^Q-\d{5,}\// }).allTextContents()) {
      expect(no).toContain(`/GNS/${roman}/${year}`)
    }
  })

  // No match is not an empty list.
  test("a search with no match names the term, not an empty list", async ({ page }) => {
    await page.goto("/quotations")
    await page.getByPlaceholder("Cari nomor quotation atau klien...").fill("zzz-tidak-ada-zzz")
    await expect(page.getByText('Tidak ada hasil untuk "zzz-tidak-ada-zzz".')).toBeVisible()
    await expect(page.getByText("Belum ada Quotation.")).toHaveCount(0)
  })

  test("a status filter narrows the search and its chip removes it", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const lines = [{ item, qty: 1, price: 30_000 }]
    const open = await seed.quotation({ client, lines })
    const dropped = await seed.quotation({ client, lines })
    await seed.setQuotationStatus(dropped.id, "cancelled", "Klien tidak jadi memesan")

    await page.goto("/quotations")
    await page.getByPlaceholder("Cari nomor quotation atau klien...").fill(seed.prefix)
    const rows = page.getByRole("row", { name: new RegExp(client.name) })
    await expect(rows).toHaveCount(2)

    await page.getByRole("button", { name: "Filter", exact: true }).click()
    const filter = page.getByRole("dialog", { name: "Filter Quotation" })
    await filter
      .getByRole("group", { name: "Status Quotation" })
      .getByRole("button", { name: "Dibatalkan" })
      .click()
    await filter.getByRole("button", { name: "Terapkan" }).click()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText(dropped.quotationNo)
    await expect(rows).toContainText("Dibatalkan")

    // Removing the chip keeps the search.
    await page.getByRole("button", { name: "Hapus filter Status: Dibatalkan" }).click()
    await expect(rows).toHaveCount(2)
    await expect(page.getByRole("link", { name: open.quotationNo })).toBeVisible()
    await expect(page.getByPlaceholder("Cari nomor quotation atau klien...")).toHaveValue(
      seed.prefix,
    )
  })

  // Narrower result moves the reader.
  test("removing a chip past the last page lands on the new last page", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const lines = [{ item, qty: 1, price: 30_000 }]
    for (let i = 0; i < 4; i++) await seed.quotation({ client, lines })
    for (let i = 0; i < 2; i++) {
      const q = await seed.quotation({ client, lines })
      await seed.setQuotationStatus(q.id, "cancelled", "Klien tidak jadi memesan")
    }

    await page.goto("/quotations")
    await page.getByPlaceholder("Cari nomor quotation atau klien...").fill(seed.prefix)
    const rows = page.getByRole("row", { name: new RegExp(client.name) })
    await expect(rows).toHaveCount(6)
    await page.getByRole("button", { name: "Filter", exact: true }).click()
    const filter = page.getByRole("dialog", { name: "Filter Quotation" })
    const statuses = filter.getByRole("group", { name: "Status Quotation" })
    await statuses.getByRole("button", { name: "Draf" }).click()
    await statuses.getByRole("button", { name: "Dibatalkan" }).click()
    await filter.getByRole("button", { name: "Terapkan" }).click()

    await page.getByRole("button", { name: /^\d+ Baris$/ }).click()
    await page.getByRole("menuitemradio", { name: "5 Baris", exact: true }).click()
    await page.getByRole("button", { name: "2", exact: true }).click()
    await expect(rows).toHaveCount(1)

    await page.getByRole("button", { name: "Hapus filter Status: Draf" }).click()
    await expect(rows).toHaveCount(2)
    await expect(page.getByText("Menampilkan 1-2 dari 2 Quotation")).toBeVisible()
    await expect(page.getByRole("button", { name: "1", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    )
    // A card swaps the status.
    const card = page.getByRole("button", { name: /^Draf \d/ })
    await card.click()
    await expect(page).toHaveURL(/status=draft/)
    await expect(card).toHaveAttribute("aria-pressed", "true")
    await card.click()
    await expect(rows).toHaveCount(5)
  })
})

test.describe("quotation product dialog", () => {
  type VendorLink = { vendorId: number; productUrl?: string; costPrice?: string }
  const vendorLink = async (itemId: number, vendorId: number) =>
    (await api<VendorLink[]>("GET", `/items/${itemId}/vendors`)).find(
      (v) => v.vendorId === vendorId,
    )

  // Tambah Produk with the product.
  async function addLine(page: Page, qid: number, name: string): Promise<Locator> {
    await page.goto(`/quotations/${qid}/edit`)
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Tambah Produk" }).click()
    const product = page.getByRole("dialog", { name: "Tambah Produk ke Quotation" })
    await product.getByLabel("Nama Produk Request *").fill(name)
    await product.getByLabel("Nama Produk Offer *").fill(name)
    await page.getByRole("option", { name }).click()
    await product.getByLabel("Jumlah Produk *").fill("2")
    return product
  }

  // Typed key by key.
  async function typeRupiah(field: Locator, text: string): Promise<void> {
    await field.fill("")
    await field.pressSequentially(text)
    await expect(field).toHaveValue(text)
  }

  // Dots group thousands.
  test("a second line saves typed 200.000 as Rp200.000", async ({ page, seed }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const first = await seed.item({ vendor, cost: 60_000 })
    const second = await seed.item({ vendor, cost: 60_000, label: "Tali Baja" })
    const q = await seed.quotation({
      client,
      lines: [{ item: first, qty: 1, price: 100_000, cost: 60_000 }],
    })

    const product = await addLine(page, q.id, second.name)
    await expect(product.getByLabel("Nama Vendor *")).toHaveValue(vendor.name)
    await typeRupiah(product.getByLabel("Harga Beli Satuan *"), "200.000")
    await typeRupiah(product.getByLabel("Harga Jual Satuan *"), "200.000")
    await product.getByRole("button", { name: "Simpan Data" }).click()
    const confirm = page.getByRole("dialog", { name: "Konfirmasi Perubahan Harga" })
    await expect(confirm).toContainText("Harga beli dari Rp60.000 menjadi Rp200.000")
    await confirm.getByRole("button", { name: "Ya, Ubah" }).click()
    await expect(product).toBeHidden()

    await expect
      .poll(async () =>
        (await seed.getQuotation(q.id)).items
          .filter((l) => l.itemType === "product" && l.offeredItemId === second.id)
          .map((l) => [l.costPrice, l.sellingPrice]),
      )
      .toEqual([["200000.00", "200000.00"]])
    await expect(page.locator("main")).toContainText("Rp200.000")
  })

  // Product link saves in the same dialog.
  test("a new line takes its product link in the same dialog", async ({ page, seed }) => {
    const link = "https://www.example.com/tali-baja"
    const client = await seed.client()
    const vendor = await seed.vendor()
    const other = await seed.vendor({ label: "Vendor Baru" })
    const first = await seed.item({ vendor, cost: 60_000 })
    const second = await seed.item({ vendor, cost: 60_000, label: "Tali Baja" })
    const q = await seed.quotation({
      client,
      lines: [{ item: first, qty: 1, price: 100_000, cost: 60_000 }],
    })

    const product = await addLine(page, q.id, second.name)
    await product.getByLabel("Nama Vendor *").fill(other.name)
    await page.getByRole("option", { name: new RegExp(other.name) }).click()
    await product.getByLabel("Link Produk").fill("javascript:alert(1)")
    await expect(
      product.getByText("Link produk harus diawali http:// atau https://."),
    ).toBeVisible()
    await expect(product.getByRole("button", { name: "Simpan Data" })).toBeDisabled()
    await product.getByLabel("Link Produk").fill(link)
    await product.getByRole("button", { name: "Simpan Data" }).click()
    await expect(product).toBeHidden()

    await expect
      .poll(async () =>
        (await seed.getQuotation(q.id)).items
          .filter((l) => l.itemType === "product" && l.offeredItemId === second.id)
          .map((l) => [l.vendorId, l.productUrl]),
      )
      .toEqual([[other.id, link]])
    expect((await vendorLink(second.id, other.id))?.productUrl).toBe(link)
  })

  test("a saved line changes its product link and keeps its cost", async ({ page, seed }) => {
    const link = "https://www.example.com/baut-baja"
    const client = await seed.client()
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 75_000 })
    const q = await seed.quotation({
      client,
      lines: [{ item, qty: 1, price: 100_000, cost: 75_000 }],
    })

    await page.goto(`/quotations/${q.id}/edit`)
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Ubah produk 1" }).click()
    const product = page.getByRole("dialog", { name: "Ubah Produk Quotation" })
    await expect(product.getByLabel("Link Produk")).toHaveValue("")
    await product.getByLabel("Link Produk").fill(link)
    await product.getByRole("button", { name: "Simpan Perubahan" }).click()
    await expect(product).toBeHidden()
    await expect.poll(async () => (await vendorLink(item.id, vendor.id))?.productUrl).toBe(link)
    expect((await vendorLink(item.id, vendor.id))?.costPrice).toBe("75000.00")

    // Reopened field holds the stored link.
    await page.getByRole("button", { name: "Ubah produk 1" }).click()
    await expect(product.getByLabel("Link Produk")).toHaveValue(link)
    await expect(
      product.getByRole("link", { name: "Buka produk di example.com di tab baru" }),
    ).toHaveAttribute("href", link)
  })

  // Profit past 1000 percent once failed.
  test.describe("as operational input", () => {
    test.use({ session: "operational_input" })

    for (const [price, typed, stored, shown] of [
      [900_000, "400.000", "400000.00", "Rp400.000"],
      [1_100_000, "1.000", "1000.00", "Rp1.000"],
    ] as const) {
      test(`a priced line saves a cost typed ${typed}`, async ({ page, seed }) => {
        const client = await seed.client()
        const vendor = await seed.vendor()
        const item = await seed.item({ vendor, cost: 385_000 })
        const q = await seed.quotation({
          client,
          lines: [{ item, qty: 4, price, cost: 385_000 }],
        })

        await page.goto(`/quotations/${q.id}/edit`)
        await page.getByRole("button", { name: "Lanjut" }).click()
        await page.getByRole("button", { name: "Ubah produk 1" }).click()
        const product = page.getByRole("dialog", { name: "Ubah Produk Quotation" })
        await expect(product.getByLabel("Harga Jual Satuan *")).toHaveCount(0)
        await typeRupiah(product.getByLabel("Harga Beli Satuan *"), typed)
        const freed = page.waitForResponse(
          (r) => r.request().method() === "DELETE" && r.url().includes("/locks/"),
        )
        await product.getByRole("button", { name: "Simpan Perubahan" }).click()
        const confirm = page.getByRole("dialog", { name: "Konfirmasi Perubahan Harga" })
        await expect(confirm).toContainText(`Harga beli dari Rp385.000 menjadi Rp${typed}`)
        await confirm.getByRole("button", { name: "Ya, Ubah" }).click()
        await expect(product).toBeHidden()
        await freed

        await expect
          .poll(async () =>
            (await seed.getQuotation(q.id)).items
              .filter((l) => l.itemType === "product")
              .map((l) => [l.costPrice, l.sellingPrice]),
          )
          .toEqual([[stored, `${price}.00`]])
        await expect(page.locator("main")).toContainText(shown)
      })
    }
  })
})

test.describe("quotation discount", () => {
  // Comma starts the percent decimals.
  test("a discount typed as 2,5 is 2.5 percent everywhere", async ({ page, seed }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 60_000 })
    const q = await seed.quotation({
      client,
      lines: [{ item, qty: 2, price: 100_000, cost: 60_000 }],
    })

    await page.goto(`/quotations/${q.id}/edit`)
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Tambah Diskon" }).click()
    const dialog = page.getByRole("dialog", { name: "Diskon Produk" })
    const pct = dialog.getByLabel("Persentase Diskon *")
    await pct.fill("101")
    await expect(dialog.getByText("Diskon harus berupa angka antara 0 dan 100.")).toBeVisible()
    await expect(dialog.getByRole("button", { name: "Simpan Data" })).toBeDisabled()
    await pct.fill("")
    await pct.pressSequentially("2,5")
    await dialog.getByRole("button", { name: "Simpan Data" }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole("button", { name: "Diskon (2,5%)" })).toBeVisible()
    await expect.poll(async () => (await seed.getQuotation(q.id)).discountPct).toBe("2.50")

    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await expect(page.locator("main")).toContainText("Diskon Produk 2,5%")

    // Discount 2,5% of 2 x 100.000 is 5.000.
    await page.goto(`/quotations/${q.id}`)
    await expect(amountAfter(costBreakdown(page), "Diskon Produk 2,5%")).toHaveText(
      `- ${rupiah(5_000)}`,
    )
  })

  // Steps compound on product gross.
  test("stacked steps show a row each", async ({ page, seed }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 60_000 })
    const q = await seed.quotation({
      client,
      lines: [{ item, qty: 2, price: 100_000, cost: 60_000 }],
    })

    await page.goto(`/quotations/${q.id}/edit`)
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Tambah Diskon" }).click()
    const dialog = page.getByRole("dialog", { name: "Diskon Produk" })
    const steps = dialog.getByTestId("discount-step")
    await steps.nth(0).getByLabel("Persentase Diskon *").fill("10")
    await dialog.getByRole("button", { name: "Tambah Diskon" }).click()
    await steps.nth(1).getByText("Nominal (Rp)").click()
    await steps.nth(1).getByLabel("Nominal Diskon *").pressSequentially("20000")
    await dialog.getByRole("button", { name: "Tambah Diskon" }).click()
    await steps.nth(2).getByLabel("Persentase Diskon *").fill("5")
    // From 200.000 less 20.000, 20.000, 8.000.
    await expect(dialog.getByTestId("discount-total")).toHaveText(
      `Total diskon ${rupiah(48_000)} dari total produk ${rupiah(200_000)}.`,
    )
    await dialog.getByRole("button", { name: "Simpan Data" }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole("button", { name: "Diskon (3 Tahap)" })).toBeVisible()
    await expect
      .poll(async () => (await seed.getQuotation(q.id)).discountSteps?.map((s) => s.amount))
      .toEqual(["20000.00", "20000.00", "8000.00"])

    await page.goto(`/quotations/${q.id}`)
    const breakdown = costBreakdown(page)
    await expect(amountAfter(breakdown, "Diskon Produk 10%")).toHaveText(`- ${rupiah(20_000)}`)
    await expect(amountAfter(breakdown, "Diskon Produk")).toHaveText(`- ${rupiah(20_000)}`)
    await expect(amountAfter(breakdown, "Diskon Produk 5%")).toHaveText(`- ${rupiah(8_000)}`)
    await expect(amountAfter(breakdown, "Sub Total")).toHaveText(rupiah(152_000))
  })
})

test.describe("quotation PPN", () => {
  test("a draft switched to no PPN totals without tax", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 10_000 }] })

    await page.goto(`/quotations/${q.id}/edit`)
    await page.getByRole("button", { name: "Lanjut" }).click()
    const ppn = page.getByRole("switch", { name: "Kenakan PPN 12%" })
    await expect(ppn).toHaveAttribute("aria-checked", "true")
    await expect(page.getByText("PPN 12%", { exact: true })).toBeVisible()
    await ppn.click()
    await expect(ppn).toHaveAttribute("aria-checked", "false")
    await expect(page.getByText("Tanpa PPN", { exact: true })).toBeVisible()
    await expect(page.getByText("DPP Nilai Lain", { exact: true })).toHaveCount(0)
    await expect
      .poll(async () => {
        const d = await api<{ ppnEnabled: boolean; ppnAmount: string; grandTotal: string }>(
          "GET",
          `/quotations/${q.id}`,
        )
        return [d.ppnEnabled, Number(d.ppnAmount), Number(d.grandTotal)]
      })
      .toEqual([false, 0, 10_000])

    await page.goto(`/quotations/${q.id}`)
    const costs = costBreakdown(page)
    await expect(amountAfter(costs, "PPN")).toHaveText("Tanpa PPN")
    await expect(costs.getByText("PPN 12%", { exact: true })).toHaveCount(0)
    await expect(amountAfter(costs, "Grand Total")).toHaveText(rupiah(10_000))
  })

  test("shipping switched to no PPN adds no tax", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 100_000 }] })

    await page.goto(`/quotations/${q.id}/edit?step=3`)
    await page.getByLabel(/^Biaya Pengiriman/).fill("50.000")
    await page.getByRole("switch", { name: "Ongkir Kena PPN" }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Simpan", exact: true }).click()
    await expect
      .poll(async () => {
        const d = await api<{ ppnAmount: string; grandTotal: string }>("GET", `/quotations/${q.id}`)
        return [Number(d.ppnAmount), Number(d.grandTotal)]
      })
      .toEqual([11_000, 161_000])

    await page.goto(`/quotations/${q.id}`)
    await expect(amountAfter(costBreakdown(page), "Ongkir tanpa PPN")).toHaveText(rupiah(50_000))
  })
})

test("a second offer search after a pick reopens the list", async ({ page, seed }) => {
  const client = await seed.client()
  const item = await seed.item()
  await page.goto("/quotations/add")
  await page.getByLabel("Cari klien").fill(seed.prefix)
  await page.getByRole("button", { name: new RegExp(client.name) }).click()
  await page.getByRole("button", { name: "Lanjut" }).click()
  await page.getByRole("button", { name: "Tambah Produk" }).click()

  const product = page.getByRole("dialog", { name: "Tambah Produk ke Quotation" })
  const offer = product.getByLabel("Nama Produk Offer *")
  await offer.fill(item.name)
  await page.getByRole("option", { name: item.name }).click()
  await expect(offer).toHaveValue(item.name)

  // Focus stays, typing reopens the list.
  await expect(offer).toBeFocused()
  await page.keyboard.type(" zz")
  await page.getByRole("button", { name: "Tambah Produk Baru" }).click()
  await expect(page.getByRole("dialog", { name: "Tambah Produk Baru" })).toBeVisible()
})

test.describe("quotation purchase hints", () => {
  async function openProductDialog(page: Page, seed: SalesSeed): Promise<Locator> {
    const client = await seed.client()
    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Tambah Produk" }).click()
    return page.getByRole("dialog", { name: "Tambah Produk ke Quotation" })
  }

  test("the product dialog shows the stock and the last purchase price", async ({
    page,
    seed,
    buy,
  }) => {
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 100_000 })
    // Bought for stock, no PO.
    await buy.purchase({ vendor, lines: [{ item, qty: 10, price: 40_000 }] })

    const product = await openProductDialog(page, seed)
    await product.getByLabel("Nama Produk Request *").fill(item.name)
    await product.getByLabel("Nama Produk Offer *").fill(item.name)
    const option = page.getByRole("option", { name: new RegExp(item.name) })
    await expect(option).toContainText("Stok 10 PCS")
    await option.click()

    await expect(product.getByRole("status").filter({ hasText: "Stok: 10 PCS" })).toHaveText(
      `Stok: 10 PCS, rata-rata Rp40.000. Harga beli dari pembelian ${indonesianDate(wibDay())}.`,
    )
    await expect(product.getByLabel("Nama Vendor *")).toHaveValue(vendor.name)
    await expect(product.getByLabel("Harga Beli Satuan *")).toHaveValue("40.000")
  })

  test("an Excel RFQ marks a line whose product is in stock", async ({ page, seed, buy }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const stocked = await seed.item({ vendor, cost: 30_000 })
    const other = await seed.item({ vendor, cost: 30_000 })
    await buy.opening(stocked, 4, 30_000)

    await page.goto("/quotations/add")
    await page.getByLabel("Cari klien").fill(seed.prefix)
    await page.getByRole("button", { name: new RegExp(client.name) }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.locator('input[type="file"][accept=".csv,.xlsx"]').setInputFiles({
      name: "permintaan.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: xlsx({
        rows: [
          ["No", "Kode IMPA", "Nama", "Jumlah", "Satuan"],
          [1, stocked.impaCode, stocked.name, 2, "PCS"],
          [2, other.impaCode, other.name, 2, "PCS"],
        ],
      }),
    })
    await expect(page.getByText("Berhasil mengimpor 2 produk", { exact: false })).toBeVisible()
    // Only the stocked line.
    await expect(page.locator("main").getByText("Ada stok", { exact: true })).toHaveCount(1)
  })

  test("a cost older than 6 months is left blank to be priced", async ({ page, seed }) => {
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 100_000 })
    expireVendorPrice(item.vendorProductId ?? 0)

    const product = await openProductDialog(page, seed)
    await product.getByLabel("Nama Produk Request *").fill(item.name)
    await product.getByLabel("Nama Produk Offer *").fill(item.name)
    await page.getByRole("option", { name: new RegExp(item.name) }).click()

    await expect(product.getByLabel("Harga Beli Satuan *")).toHaveValue("")
    await expect(product).toContainText("sudah lewat 6 bulan. Isi harga baru.")
    // Vendor opens after the qty.
    await product.getByLabel("Jumlah Produk *").fill("1")
    await product.getByLabel("Nama Vendor *").click()
    await expect(page.getByRole("option", { name: new RegExp(vendor.name) })).toContainText(
      "Harga lewat 6 bulan",
    )
  })
})
