import { expect, openMenu, test } from "./fixtures"
import { adminCredentials, type Role } from "./support/env"

// Links in menu order, per role.
const master = ["Produk & Jasa", "Vendor", "Klien"]
const operations = [
  "Quotation",
  "Purchase Order",
  "Tambah Pembelian",
  "Monitoring Pembelian",
  "Stok Barang",
]
const menu: Record<Role, readonly string[]> = {
  superadmin: [
    "Dashboard",
    ...operations,
    "Catatan Pembelian",
    "Catatan Penjualan",
    "Rekap Pajak",
    "Kas & Bank",
    "Piutang & Hutang",
    "Laporan Laba",
    ...master,
    "Manajemen Pengguna",
  ],
  operational: ["Dashboard", ...operations, "Laporan Laba", ...master],
  operational_input: ["Dashboard", ...operations, ...master],
  finance: [
    "Dashboard",
    "Quotation",
    "Purchase Order",
    "Stok Barang",
    "Catatan Pembelian",
    "Catatan Penjualan",
    "Rekap Pajak",
    "Kas & Bank",
    "Piutang & Hutang",
    "Laporan Laba",
    ...master,
  ],
  finance_input: [
    "Dashboard",
    "Purchase Order",
    "Catatan Penjualan",
    "Kas & Bank",
    "Piutang",
    ...master,
  ],
}

test.describe("login", () => {
  test.use({ session: "anonymous" })

  test("the login form signs a user in", async ({ page }) => {
    const admin = adminCredentials()
    await page.goto("/login")
    await page.getByLabel("Email").fill(admin.email)
    await page.getByLabel("Kata Sandi", { exact: true }).fill(admin.password)
    await page.getByRole("button", { name: "Masuk" }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(
      page.getByRole("navigation").getByRole("link", { name: "Dashboard", exact: true }),
    ).toBeVisible()
  })
})

for (const role of Object.keys(menu) as Role[]) {
  test.describe(`${role} shell`, () => {
    test.use({ session: role })

    test("shows exactly the pages the role may open", async ({ page }) => {
      await page.goto("/")
      const nav = page.locator("aside nav")
      await expect(nav.getByRole("button", { name: "Master Data" })).toBeVisible()
      // Folded groups stay in the page.
      await expect(nav.locator("a")).toHaveText([...menu[role]])
    })

    test("every link opens its page", async ({ page }) => {
      await page.goto("/")
      for (const name of menu[role]) {
        await openMenu(page, name)
        await expect(page.locator("aside nav a[aria-current=page]")).toHaveText(name)
        await expect(page.locator("main h1")).toBeVisible()
      }
    })
  })
}

test("only the content scrolls, never the page around it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 })
  await page.goto("/purchases/add")
  await expect(page.getByLabel("Jumlah baris 1")).toBeAttached()
  const over = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)
  expect(over).toBe(0)
})
