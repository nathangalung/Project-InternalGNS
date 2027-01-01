import { expect, test } from "./support/seed"

// Base UI pickers by keyboard.

test("the unit picker in the product filter is driven by the keyboard", async ({ page }) => {
  await page.goto("/products")
  await page.getByRole("main").getByRole("button", { name: "Filter", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Filter Produk" })
  const unit = dialog.getByRole("combobox", { name: "Satuan" })

  await unit.click()
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await unit.fill("zzqx")
  await expect(page.getByText("Tidak ada hasil")).toBeVisible()

  await unit.fill("pcs")
  await expect(page.getByRole("option", { name: /^PCS/ })).toBeVisible()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expect(unit).toHaveValue("PCS")
  await expect(page.getByRole("listbox")).toHaveCount(0)

  await unit.fill("pc")
  await expect(page.getByRole("listbox")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await expect(dialog).toBeVisible()
})

test("the dashboard year select opens, picks and closes", async ({ page }) => {
  await page.goto("/")
  const year = page.getByRole("combobox", { name: "Tahun" })
  const current = String(new Date().getFullYear())
  await expect(year).toContainText(current)

  await year.focus()
  await page.keyboard.press("ArrowDown")
  await expect(page.getByRole("option", { name: current })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await expect(year).toBeFocused()

  await page.keyboard.press("ArrowDown")
  await expect(page.getByRole("option", { name: current })).toBeFocused()
  await page.keyboard.press("End")
  await expect(page.getByRole("option", { name: "Semua Tahun" })).toBeFocused()
  await page.keyboard.press("ArrowUp")
  await expect(page.getByRole("option", { name: "2024" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await expect(year).toContainText("2024")
})

test("the country code picker searches inside its panel", async ({ page }) => {
  await page.goto("/clients")
  await page.getByRole("main").getByRole("button", { name: "Tambah Klien" }).click()
  const dialog = page.getByRole("dialog", { name: "Tambah Klien" })
  const country = dialog.getByRole("combobox", { name: /^Negara/ })
  await expect(country).toBeDisabled()
  await dialog.getByLabel("Nama Perusahaan *").fill("Uji Pemilih Negara")
  await expect(country).toHaveText("IDN - Indonesia")

  await country.click()
  const search = page.getByRole("combobox", { name: "Cari negara" })
  await expect(search).toBeFocused()
  await search.fill("zzqx")
  await expect(page.getByText("Tidak ada hasil")).toBeVisible()
  await search.fill("idn")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expect(country).toHaveText("IDN - Indonesia")
  await expect(dialog).toBeVisible()
})

test("the client picker pages every client and keeps the search", async ({ page, seed }) => {
  for (let i = 0; i < 11; i++) await seed.client({ complete: false, label: "Halaman" })

  await page.goto("/quotations/add")
  const pager = page.getByText(/^Menampilkan \d+-\d+ dari \d+ klien$/)
  await expect(pager).toHaveText(/^Menampilkan 1-10 dari \d+ klien$/)

  await page.getByRole("button", { name: "Halaman berikutnya" }).click()
  await expect(pager).toHaveText(/^Menampilkan 11-\d+ dari \d+ klien$/)

  await page.getByLabel("Cari klien").fill(`${seed.prefix} Halaman`)
  await expect(pager).toHaveText(/^Menampilkan 1-10 dari \d+ klien$/)
  await page.getByRole("button", { name: "Halaman berikutnya" }).click()
  await expect(pager).toHaveText(/^Menampilkan 11-\d+ dari \d+ klien$/)
})
