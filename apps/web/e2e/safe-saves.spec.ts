import type { Page } from "@playwright/test"
import { savedTokens } from "./fixtures"
import { createUser, type SeedUser, setUser, uniqueTag } from "./support/finance"
import { api } from "./support/sales"
import { expect, test } from "./support/seed"
import { submitLogin } from "./support/session"

// Typed input and other users' saves survive.

const leave = (page: Page) => page.getByRole("dialog", { name: "Tinggalkan Halaman Ini?" })

// Another user changes one stored field.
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

test("Ubah PO keeps what was typed until the new version is loaded", async ({ page, seed }) => {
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

  const conflict = page.getByRole("alert").filter({ hasText: "sudah diubah pengguna lain" })
  await expect(conflict).toBeVisible()
  await expect(terms).toHaveValue("Net 45")
  await conflict.getByRole("button", { name: "Muat Versi Terbaru" }).click()
  await expect(conflict).toBeHidden()
})

test.describe("signed out", () => {
  test.use({ session: "anonymous" })

  test("a deep link opens after the login", async ({ page }) => {
    const admin = savedTokens("superadmin").token
    const user: SeedUser = await createUser(admin, "finance", uniqueTag())
    try {
      await page.goto("/invoices?status=paid")
      await expect(page).toHaveURL(/\/login\?next=/)
      await submitLogin(page, user.email, user.password)
      await expect(page).toHaveURL(/\/invoices\?status=paid$/)
      await expect(page.getByRole("heading", { name: "Catatan Penjualan" })).toBeVisible()
    } finally {
      await setUser(admin, user, { isActive: false })
    }
  })
})
