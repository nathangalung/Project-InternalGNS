import type { StockMovement } from "../src/types/generated"
import { api, type SeedItem } from "./support/sales"
import { expect, test } from "./support/seed"

// Ledger rows stay behind.

async function pcs(): Promise<number> {
  const units = await api<{ id: number; code: string }[]>("GET", "/units")
  const id = units.find((u) => u.code === "PCS")?.id
  if (!id) throw new Error("unit PCS is not seeded")
  return id
}

// Stok Awal through the API.
async function opening(item: SeedItem, qty: number, unitCost: number): Promise<number> {
  const unitId = await pcs()
  await api<StockMovement>("POST", "/stock/opening", {
    itemId: item.id,
    unitId,
    qty: String(qty),
    unitCost: String(unitCost),
  })
  return unitId
}

test.describe("as operational input", () => {
  test.use({ session: "operational_input" })

  test("opening stock is recorded", async ({ page, seed }) => {
    const item = await seed.item()
    await page.goto("/stock")
    await page.getByRole("button", { name: "Stok Awal" }).click()
    const dialog = page.getByRole("dialog", { name: "Stok Awal" })
    await dialog.getByRole("button", { name: "Simpan" }).click()
    await expect(dialog.getByText("Pilih produk.")).toBeVisible()

    await dialog.getByRole("combobox", { name: /^Produk/ }).fill(item.name)
    await page
      .getByRole("option", { name: new RegExp(item.name) })
      .first()
      .click()
    await expect(dialog.getByRole("combobox", { name: /^Satuan/ })).toHaveValue("PCS")
    await dialog.getByLabel(/^Jumlah/).fill("3")
    await dialog.getByLabel(/^Harga per Satuan/).fill("1.500")
    await dialog.getByRole("button", { name: "Simpan" }).click()
    await expect(dialog).toBeHidden()

    await page.getByPlaceholder("Cari produk atau kode IMPA...").fill(item.name)
    const row = page.getByRole("row").filter({ hasText: item.name })
    await expect(row).toContainText("Rp1.500")
    await expect(row).toContainText("Rp4.500")
  })

  test("an adjustment lowers the stock", async ({ page, seed }) => {
    const item = await seed.item()
    await opening(item, 10, 1000)
    await page.goto("/stock")
    await page.getByPlaceholder("Cari produk atau kode IMPA...").fill(item.name)
    const row = page.getByRole("row").filter({ hasText: item.name })
    await expect(row).toContainText("Rp10.000")
    await row.getByRole("button", { name: /^Sesuaikan/ }).click()

    const dialog = page.getByRole("dialog", { name: "Sesuaikan Stok" })
    await expect(dialog).toContainText("Stok tercatat: 10 PCS")
    await dialog.getByLabel(/^Jumlah Fisik/).fill("10")
    await dialog.getByLabel(/^Alasan/).fill("Rusak saat penyimpanan")
    await dialog.getByRole("button", { name: "Simpan" }).click()
    await expect(dialog.getByText("Jumlah fisik sama dengan stok tercatat.")).toBeVisible()
    await dialog.getByLabel(/^Jumlah Fisik/).fill("8")
    await dialog.getByRole("button", { name: "Simpan" }).click()
    await expect(dialog).toBeHidden()
    await expect(row).toContainText("Rp8.000")
  })

  test("the stock ledger shows a running balance", async ({ page, seed }) => {
    const item = await seed.item()
    const unitId = await opening(item, 10, 1000)
    await api("POST", "/stock/adjustments", {
      itemId: item.id,
      unitId,
      expectedQty: "10",
      countedQty: "7",
      reason: "Hilang",
    })
    await page.goto("/stock")
    await page.getByPlaceholder("Cari produk atau kode IMPA...").fill(item.name)
    await page.getByRole("link", { name: new RegExp(item.name) }).click()

    await expect(page.getByRole("heading", { name: "Riwayat Stok" })).toBeVisible()
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Stok Barang")
    const rows = page.getByRole("row")
    // Newest first.
    await expect(rows.nth(1)).toContainText("Penyesuaian")
    await expect(rows.nth(1)).toContainText("-3")
    await expect(rows.nth(1)).toContainText("7 PCS")
    await expect(rows.nth(1)).toContainText("Hilang")
    await expect(rows.nth(2)).toContainText("Stok Awal")
    await expect(rows.nth(2)).toContainText("+10")
    await expect(rows.nth(2)).toContainText("10 PCS")
  })
})
