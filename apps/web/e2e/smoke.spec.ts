import { expect, test } from "./fixtures"
import { adminCredentials, type Role } from "./support/env"

const allSections = [
  "Ringkasan",
  "Finansial",
  "Operasional",
  "Quotation",
  "Purchase Order",
  "Invoice",
  "Tambah Pembelian",
  "Daftar Pembelian",
  "Stok Barang",
  "Laporan Laba",
  "Kas Lain",
  "Katalog Produk",
  "Daftar Vendor",
  "Daftar Klien",
  "Manajemen Pengguna",
] as const

const purchasing = ["Tambah Pembelian", "Daftar Pembelian", "Stok Barang"] as const
const masterData = ["Katalog Produk", "Daftar Vendor", "Daftar Klien"] as const

const visible: Record<Role, readonly (typeof allSections)[number][]> = {
  superadmin: allSections,
  operational: [
    "Ringkasan",
    "Operasional",
    "Quotation",
    "Purchase Order",
    ...purchasing,
    "Laporan Laba",
    ...masterData,
  ],
  operational_input: [
    "Ringkasan",
    "Operasional",
    "Quotation",
    "Purchase Order",
    ...purchasing,
    ...masterData,
  ],
  finance: [
    "Ringkasan",
    "Finansial",
    "Quotation",
    "Purchase Order",
    "Invoice",
    "Daftar Pembelian",
    "Stok Barang",
    "Laporan Laba",
    "Kas Lain",
    ...masterData,
  ],
  finance_input: ["Ringkasan", "Purchase Order", "Invoice", "Kas Lain", ...masterData],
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
      page.getByRole("navigation").getByRole("link", { name: "Ringkasan", exact: true }),
    ).toBeVisible()
  })
})

for (const role of Object.keys(visible) as Role[]) {
  test.describe(`${role} shell`, () => {
    test.use({ session: role })

    test("shows exactly the sections the role may open", async ({ page }) => {
      await page.goto("/")
      const nav = page.getByRole("navigation")
      for (const name of allSections) {
        const link = nav.getByRole("link", { name, exact: true })
        if (visible[role].includes(name)) await expect(link).toBeVisible()
        else await expect(link).toHaveCount(0)
      }
    })
  })
}
