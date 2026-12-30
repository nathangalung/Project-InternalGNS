import { expect, test } from "./fixtures"

// Base UI menus by keyboard.

test("the Periode year menu picks a year by keyboard", async ({ page }) => {
  await page.goto("/")
  const trigger = page.getByRole("main").getByRole("button", { name: "Periode: Semua Tahun" })

  await trigger.focus()
  await page.keyboard.press("ArrowDown")
  const menu = page.getByRole("menu")
  await expect(menu).toBeVisible()
  await expect(menu.getByRole("menuitemradio", { name: "Semua Tahun" })).toHaveAttribute(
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
  await expect(page.getByRole("main").getByRole("button", { name: "Periode: 2024" })).toBeFocused()
})

// Closed drawer takes no focus.
test("the mobile drawer leaves the tab order closed and closes on Escape", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 })
  await page.goto("/quotations")
  const menuBtn = page.getByRole("button", { name: "Buka menu" })
  const nav = page.locator("aside nav").getByRole("link", { name: "Quotation" })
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
  test("one group is open at a time and the page's own group reopens", async ({ page }) => {
    await page.goto("/quotations")
    const nav = page.locator("aside nav")
    const operations = nav.getByRole("button", { name: "Operasional", exact: true })
    const records = nav.getByRole("button", { name: "Pencatatan", exact: true })
    const quotations = nav.getByRole("link", { name: "Quotation", exact: true })
    await expect(operations).toHaveAttribute("aria-expanded", "true")
    await expect(records).toHaveAttribute("aria-expanded", "false")
    await expect(quotations).toBeVisible()

    await records.click()
    await expect(operations).toHaveAttribute("aria-expanded", "false")
    await expect(quotations).toBeHidden()
    await nav.getByRole("link", { name: "Catatan Penjualan" }).click()
    await expect(page.getByRole("heading", { name: "Catatan Penjualan", level: 1 })).toBeVisible()
    await expect(records).toHaveAttribute("aria-expanded", "true")
    // Going back reopens Operasional.
    await page.goBack()
    await expect(page).toHaveURL(/\/quotations$/)
    await expect(operations).toHaveAttribute("aria-expanded", "true")
    await expect(quotations).toBeVisible()
  })

  test("a page in the same group reopens it", async ({ page }) => {
    await page.goto("/quotations")
    const operations = page
      .locator("aside nav")
      .getByRole("button", { name: "Operasional", exact: true })
    await operations.click()
    await expect(operations).toHaveAttribute("aria-expanded", "false")
    await page.getByRole("button", { name: "Quotation Baru" }).click()
    await expect(page).toHaveURL(/\/quotations\/add$/)
    await expect(operations).toHaveAttribute("aria-expanded", "true")
  })

  test("the dashboards are tabs of one menu link", async ({ page }) => {
    await page.goto("/")
    const tabs = page.getByRole("navigation", { name: "Tampilan Dashboard" })
    await tabs.getByRole("link", { name: "Finansial" }).click()
    await expect(page.getByRole("heading", { name: "Dashboard Finansial" })).toBeVisible()
    await tabs.getByRole("link", { name: "Operasional" }).click()
    await expect(page.getByRole("heading", { name: "Dashboard Operasional" })).toBeVisible()
    await expect(tabs.getByRole("link", { name: "Operasional" })).toHaveAttribute(
      "aria-current",
      "page",
    )
  })

  test.describe("as finance input", () => {
    test.use({ session: "finance_input" })

    test("a group with one page is a plain link", async ({ page }) => {
      await page.goto("/")
      const nav = page.locator("aside nav")
      await expect(nav.getByRole("link", { name: "Kas Lain" })).toBeVisible()
      await expect(nav.getByRole("button")).toHaveText(["Master Data"])
      await expect(page.getByRole("navigation", { name: "Tampilan Dashboard" })).toHaveCount(0)
    })
  })
})
