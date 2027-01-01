import { readFile } from "node:fs/promises"
import { wibDay } from "./support/invoices"
import { expect, indonesianDate, type PurchaseSeed, test } from "./support/purchasing"
import type { SalesSeed } from "./support/sales"

// Laporan Laba through the UI.

// PO covered from stock, Aktual.
async function coveredPo(seed: SalesSeed, buy: PurchaseSeed) {
  const client = await seed.client()
  const vendor = await seed.vendor()
  const item = await seed.item({ vendor, cost: 60_000 })
  await buy.opening(item, 5, 50_000)
  const q = await seed.quotation({ client, lines: [{ item, qty: 3, price: 100_000 }] })
  const po = await seed.accept(q.id)
  const [line] = await buy.poLines(po.id)
  await buy.take(po.id, line.id, 3)
  return { client, q, po }
}

test("the profit report filters by period and client", async ({ page, seed, buy }) => {
  const { client, q, po } = await coveredPo(seed, buy)
  const today = wibDay()

  await page.goto("/profit-report")
  await expect(page.getByRole("heading", { name: "Laporan Laba", level: 1 })).toBeVisible()
  await page.getByRole("button", { name: "Filter", exact: true }).click()
  const filter = page.getByRole("dialog", { name: "Filter Laporan Laba" })
  await filter.getByLabel("Dari Tanggal PO").fill(today)
  await filter.getByLabel("Sampai Tanggal PO").fill(today)
  await filter.getByLabel("Klien").fill(client.name)
  await page.getByRole("option", { name: client.name }).click()
  await filter.getByRole("button", { name: "Aktual", exact: true }).click()
  await filter.getByRole("button", { name: "Terapkan" }).click()
  await expect(filter).toBeHidden()

  for (const chip of [
    `Dari: ${indonesianDate(today)}`,
    `Sampai: ${indonesianDate(today)}`,
    `Klien: ${client.name}`,
    "Status Laba: Aktual",
  ]) {
    await expect(page.getByRole("button", { name: `Hapus filter ${chip}` })).toBeVisible()
  }
  const rows = page.locator("main tbody tr")
  await expect(rows).toHaveCount(1)
  await expect(rows.first().getByRole("link", { name: po.poNumber ?? "" })).toHaveAttribute(
    "href",
    `/purchase-orders/${q.id}`,
  )
  await expect(rows.first()).toContainText(client.name)
  await expect(rows.first()).toContainText("Aktual")

  // Estimasi leaves this PO out.
  await page.getByRole("button", { name: "Hapus filter Status Laba: Aktual" }).click()
  await page.getByRole("button", { name: "Filter", exact: true }).click()
  await filter.getByRole("button", { name: "Estimasi", exact: true }).click()
  await filter.getByRole("button", { name: "Terapkan" }).click()
  await expect(page.locator("main")).toContainText("Tidak ada hasil")
})

test("the profit report exports the filtered rows to Excel", async ({ page, seed, buy }) => {
  const { client } = await coveredPo(seed, buy)
  // Headless Chromium lacks save dialog.
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined })
  })

  await page.goto(`/profit-report?client=${client.id}`)
  await expect(
    page.getByRole("button", { name: `Hapus filter Klien: ${client.name}` }),
  ).toBeVisible()
  const download = page.waitForEvent("download")
  await page.getByRole("button", { name: "Ekspor Excel" }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe("profit-report-export.xlsx")
  expect(await file.failure()).toBeNull()
  // XLSX is a zip.
  expect((await readFile(await file.path())).subarray(0, 2).toString()).toBe("PK")
})

test("the profit filter refuses a typed client and reversed dates", async ({ page }) => {
  await page.goto("/profit-report")
  await page.getByRole("button", { name: "Filter", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Filter Laporan Laba" })
  await dialog.getByLabel("Dari Tanggal PO").fill("2026-12-10")
  await dialog.getByLabel("Sampai Tanggal PO").fill("2026-12-01")
  await dialog.getByRole("combobox", { name: "Klien" }).fill("PT Tidak Dipilih")
  await page.keyboard.press("Tab")
  await dialog.getByRole("button", { name: "Terapkan" }).click()
  await expect(dialog.getByText("Tanggal akhir tidak boleh sebelum tanggal awal.")).toBeVisible()
  await expect(dialog.getByText("Pilih klien dari daftar.")).toBeVisible()
  await dialog.getByRole("button", { name: "Hapus Filter" }).click()
  await dialog.getByRole("button", { name: "Terapkan" }).click()
  await expect(dialog).toBeHidden()
})
