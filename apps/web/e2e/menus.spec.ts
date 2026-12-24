import { expect, test } from "./fixtures"

// Base UI menus by keyboard.

test("the Grafik year menu picks a year by keyboard", async ({ page }) => {
  await page.goto("/")
  const current = String(new Date().getFullYear())
  const trigger = page.getByRole("main").getByRole("button", { name: `Grafik: ${current}` })

  await trigger.focus()
  await page.keyboard.press("ArrowDown")
  const menu = page.getByRole("menu")
  await expect(menu).toBeVisible()
  await expect(menu.getByRole("menuitemradio", { name: `Tahun ${current}` })).toHaveAttribute(
    "aria-checked",
    "true",
  )
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(trigger).toBeFocused()

  await page.keyboard.press("ArrowDown")
  await expect(menu).toBeVisible()
  await page.keyboard.press("End")
  await expect(menu.getByRole("menuitemradio", { name: "Tahun 2024" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("main").getByRole("button", { name: "Grafik: 2024" })).toBeFocused()
})

// Closed drawer takes no focus.
test("the mobile drawer leaves the tab order closed and closes on Escape", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 })
  await page.goto("/quotations")
  const menuBtn = page.getByRole("button", { name: "Buka menu" })
  const nav = page.getByRole("link", { name: "Katalog Produk" })
  await expect(nav).toBeHidden()

  // Tab skips the closed drawer.
  await menuBtn.focus()
  await page.keyboard.press("Tab")
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest("aside")))).toBe(false)

  await menuBtn.click()
  await expect(menuBtn).toHaveAttribute("aria-expanded", "true")
  await expect(nav).toBeVisible()
  await expect(page.getByRole("button", { name: "Tutup menu" }).last()).toBeFocused()

  await page.keyboard.press("Escape")
  await expect(nav).toBeHidden()
  await expect(menuBtn).toBeFocused()
})

test("the page-size menu picks a size and leaves the page scrollable", async ({ page }) => {
  await page.goto("/quotations")
  const main = page.getByRole("main")
  const trigger = main.getByRole("button", { name: /^\d+ Baris$/ })
  await expect(trigger).toHaveText("10 Baris")

  await trigger.click()
  const menu = page.getByRole("menu")
  await expect(menu.getByRole("menuitemradio")).toHaveText(["5 Baris", "10 Baris", "15 Baris"])
  const locks = await page.evaluate(() => [
    document.body.getAttribute("style"),
    getComputedStyle(document.querySelector("main") as HTMLElement).overflowY,
  ])
  expect(locks).toEqual([null, "auto"])

  // An outside press closes it
  await main.getByRole("heading", { level: 1 }).click()
  await expect(menu).toHaveCount(0)

  await trigger.focus()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Home")
  await page.keyboard.press("Enter")
  await expect(trigger).toHaveText("5 Baris")
  await expect(trigger).toBeFocused()
  await expect(main.locator("tbody tr")).toHaveCount(5)
})

test.describe("grouped sidebar", () => {
  test("a group heading folds its links and the active group reopens", async ({ page }) => {
    await page.goto("/quotations")
    const nav = page.locator("aside nav")
    const sales = nav.getByRole("button", { name: "Penjualan", exact: true })
    const buying = nav.getByRole("button", { name: "Pembelian", exact: true })
    const quotations = nav.getByRole("link", { name: "Quotation", exact: true })
    await expect(sales).toHaveAttribute("aria-expanded", "true")
    await expect(buying).toHaveAttribute("aria-expanded", "true")
    await expect(quotations).toBeVisible()

    await buying.click()
    await expect(buying).toHaveAttribute("aria-expanded", "false")
    await expect(nav.getByRole("link", { name: "Stok Barang" })).toBeHidden()
    await buying.click()
    await expect(nav.getByRole("link", { name: "Stok Barang" })).toBeVisible()

    await sales.click()
    await expect(quotations).toBeHidden()
    await nav.getByRole("link", { name: "Stok Barang" }).click()
    await expect(page.getByRole("heading", { name: "Stok Barang", level: 1 })).toBeVisible()
    await expect(sales).toHaveAttribute("aria-expanded", "false")
    // Going back reopens Penjualan.
    await page.goBack()
    await expect(page).toHaveURL(/\/quotations$/)
    await expect(sales).toHaveAttribute("aria-expanded", "true")
    await expect(quotations).toBeVisible()
  })

  test("a page in the same group reopens it", async ({ page }) => {
    await page.goto("/quotations")
    const sales = page.locator("aside nav").getByRole("button", { name: "Penjualan", exact: true })
    await sales.click()
    await expect(sales).toHaveAttribute("aria-expanded", "false")
    await page.getByRole("button", { name: "Quotation Baru" }).click()
    await expect(page).toHaveURL(/\/quotations\/add$/)
    await expect(sales).toHaveAttribute("aria-expanded", "true")
  })

  test.describe("as finance input", () => {
    test.use({ session: "finance_input" })

    test("only the groups the role opens are listed", async ({ page }) => {
      await page.goto("/invoices")
      const nav = page.locator("aside nav")
      await expect(nav.getByRole("button", { name: "Keuangan", exact: true })).toBeVisible()
      await expect(nav.getByRole("link", { name: "Kas Lain" })).toBeVisible()
      await expect(nav.getByRole("button", { name: "Pembelian", exact: true })).toHaveCount(0)
      await expect(nav.getByRole("link", { name: "Laporan Laba" })).toHaveCount(0)
      await expect(nav.getByRole("link", { name: "Stok Barang" })).toHaveCount(0)
    })
  })
})
