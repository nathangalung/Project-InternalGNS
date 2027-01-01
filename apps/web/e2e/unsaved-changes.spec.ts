import type { Page } from "@playwright/test"
import { openMenu } from "./fixtures"
import { api, type SalesSeed } from "./support/sales"
import { expect, test } from "./support/seed"

// Typed input and other users' saves survive.

const leave = (page: Page) => page.getByRole("dialog", { name: "Tinggalkan Halaman Ini?" })

// Another user changes a stored field.
async function changeElsewhere(path: string, patch: Record<string, unknown>): Promise<void> {
  const now = await api<Record<string, unknown>>("GET", path)
  await api("PUT", path, { ...now, ...patch })
}

test("a client save keeps the field another user changed", async ({ page, seed }) => {
  const client = await seed.client()
  const renamed = seed.name("Klien Nama Baru")
  await page.goto(`/clients/${client.id}`)
  await expect(page.getByLabel("Nama Klien *")).toHaveValue(client.name)
  await changeElsewhere(`/clients/${client.id}`, { address: "Jl. Gudang Baru No. 99, Surabaya" })
  await page.getByLabel("Nama Klien *").fill(renamed)
  await page.getByRole("button", { name: "Simpan Perubahan" }).click()
  await expect
    .poll(async () => {
      const c = await api<{ name: string; address: string }>("GET", `/clients/${client.id}`)
      return [c.name, c.address]
    })
    .toEqual([renamed, "Jl. Gudang Baru No. 99, Surabaya"])
})

test("a vendor save keeps the field another user changed", async ({ page, seed }) => {
  const vendor = await seed.vendor()
  await page.goto(`/vendors/${vendor.id}`)
  await expect(page.getByLabel(/^Nama Vendor/)).toHaveValue(vendor.name)
  await changeElsewhere(`/vendors/${vendor.id}`, { email: "baru@example.com" })
  await page.getByLabel(/^Nama Narahubung/).fill("Rina")
  await page.getByRole("button", { name: "Simpan Perubahan" }).click()
  await expect
    .poll(async () => {
      const v = await api<{ contactName: string; email: string }>("GET", `/vendors/${vendor.id}`)
      return [v.contactName, v.email]
    })
    .toEqual(["Rina", "baru@example.com"])
})

test("leaving a changed client asks first", async ({ page, seed }) => {
  const client = await seed.client()
  await page.goto(`/clients/${client.id}`)
  await page.getByLabel("Nama Klien *").fill("Diketik")
  const back = page.getByRole("link", { name: "Daftar Klien" })
  await back.click()
  await leave(page).getByRole("button", { name: "Tetap di Sini" }).click()
  await expect(page.getByLabel("Nama Klien *")).toHaveValue("Diketik")
  await back.click()
  await leave(page).getByRole("button", { name: "Tinggalkan", exact: true }).click()
  await expect(page).toHaveURL(/\/clients$/)
})

// Each form's field, filled and left.
for (const [form, open, label, typed] of [
  [
    "vendor",
    async (seed: SalesSeed) => `/vendors/${(await seed.vendor()).id}`,
    /^Nama Narahubung/,
    "Rina",
  ],
  [
    "product",
    async (seed: SalesSeed) => `/products/${(await seed.item()).id}`,
    "Kode IMPA",
    "990011",
  ],
] as const) {
  test(`leaving a changed ${form} asks first`, async ({ page, seed }) => {
    await page.goto(await open(seed))
    const field = page.getByLabel(label)
    await expect(field).toBeEnabled()
    await field.fill(typed)
    await openMenu(page, "Stock")
    await leave(page).getByRole("button", { name: "Tetap di Sini" }).click()
    await expect(field).toHaveValue(typed)
    await openMenu(page, "Stock")
    await leave(page).getByRole("button", { name: "Tinggalkan", exact: true }).click()
    await expect(page).toHaveURL(/\/stock$/)
  })
}

test("the back button in the wizard's product dialog asks first", async ({ page, seed }) => {
  const client = await seed.client()
  await page.goto("/quotations")
  await page.getByRole("button", { name: "Quotation Baru" }).click()
  await page.getByPlaceholder("Cari nama perusahaan atau nama narahubung...").fill(client.name)
  await page.getByRole("button", { name: new RegExp(client.name) }).click()
  await page.getByRole("button", { name: "Lanjut" }).click()
  await page.getByRole("button", { name: "Tambah Produk" }).click()
  const product = page.getByRole("dialog", { name: "Tambah Produk" })
  const request = product.getByLabel(/^Nama Produk Request/)
  await request.fill("Lampu Sorot Dek")
  await page.goBack()
  await leave(page).getByRole("button", { name: "Tetap di Sini" }).click()
  await expect(page).toHaveURL(/\/quotations\/add$/)
  await expect(request).toHaveValue("Lampu Sorot Dek")
  await page.goBack()
  await leave(page).getByRole("button", { name: "Tinggalkan", exact: true }).click()
  await expect(page).toHaveURL(/\/quotations$/)
})

test("closing the tab on a changed client asks first", async ({ page, seed }) => {
  const client = await seed.client()
  await page.goto(`/clients/${client.id}`)
  await page.getByLabel("Nama Klien *").fill("Diketik")
  const asked = page.waitForEvent("dialog")
  await page.close({ runBeforeUnload: true })
  const dialog = await asked
  expect(dialog.type()).toBe("beforeunload")
  await dialog.dismiss()
  await expect(page.getByLabel("Nama Klien *")).toHaveValue("Diketik")
})

test("leaving a changed draft asks first, stores nothing and frees the header", async ({
  page,
  seed,
}) => {
  const client = await seed.client()
  const item = await seed.item()
  const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 25_000 }] })
  await page.goto(`/quotations/${q.id}/edit?step=4`)
  const terms = page.getByLabel("Syarat Pembayaran *")
  await terms.fill("Net 45")
  const back = page.getByRole("link", { name: "Daftar Quotation" })
  await back.click()
  await leave(page).getByRole("button", { name: "Tetap di Sini" }).click()
  await expect(terms).toHaveValue("Net 45")
  expect((await seed.getQuotation(q.id)).locks).toHaveLength(1)
  await back.click()
  await leave(page).getByRole("button", { name: "Tinggalkan", exact: true }).click()
  await expect(page).toHaveURL(/\/quotations$/)
  await expect.poll(async () => (await seed.getQuotation(q.id)).locks).toEqual([])
  expect((await seed.getQuotation(q.id)).paymentTerms).toBe(q.paymentTerms)
})

test("the PO editor keeps what was typed until the latest version is loaded", async ({
  page,
  seed,
}) => {
  const client = await seed.client()
  const item = await seed.item({ vendor: await seed.vendor(), cost: 10_000 })
  const q = await seed.quotation({ client, lines: [{ item, qty: 10, price: 15_000 }] })
  const po = await seed.accept(q.id)
  await page.goto(`/purchase-orders/${q.id}/edit?step=2`)
  await page.getByRole("button", { name: "Lanjut" }).click()
  const terms = page.getByLabel("Syarat Pembayaran (Opsional)")
  await terms.fill("Net 45")
  await seed.setPoNumber(po, `${po.poNumber}-B`)
  await page.getByRole("button", { name: "Simpan", exact: true }).click()

  const conflict = page
    .getByRole("alert")
    .filter({ hasText: "sudah berubah sejak halaman ini dibuka" })
  await expect(conflict).toBeVisible()
  await expect(terms).toHaveValue("Net 45")
  await conflict.getByRole("button", { name: "Muat Versi Terbaru" }).click()
  await expect(conflict).toBeHidden()
})
