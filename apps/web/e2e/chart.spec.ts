import type { Locator, Page } from "@playwright/test"
import { expect, test } from "./fixtures"

// Compare values within the page only.

const SCREENS = [
  { session: "operational", path: "/dashboard/operations", series: "Nilai Penjualan" },
  { session: "finance", path: "/dashboard/finance", series: "Pendapatan" },
] as const

// Whole, so every month has a point.
const YEAR = 2025

function chartPanel(page: Page, heading: RegExp): Locator {
  return page
    .getByRole("main")
    .locator("div")
    .filter({ has: page.getByRole("heading", { name: heading }) })
    .filter({ has: page.getByRole("group", { name: /^Grafik / }) })
    .last()
}

async function tooltip(chart: Locator): Promise<string[]> {
  return chart.locator('[data-slot="chart-tooltip"] text').allTextContents()
}

for (const { session, path, series } of SCREENS) {
  test.describe(`as ${session}`, () => {
    test.use({ session })
    test("the trend chart reads each value by keyboard", async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 })
      await page.goto(`${path}?from=${YEAR}-01-01&to=${YEAR}-12-31`)
      const panel = chartPanel(page, new RegExp(`^${series} per Bulan$`))
      const chart = panel.getByRole("group", { name: /^Grafik / })
      await expect(chart).toBeVisible()

      // A single tab stop, first month
      await panel.getByRole("button").last().focus()
      await page.keyboard.press("Tab")
      const jan = chart.getByRole("img", { name: new RegExp(`^Jan 25, ${series}: `) })
      await expect(jan).toBeFocused()
      await expect(jan.locator("circle").first()).toHaveCSS("opacity", "1")

      const [month, label, value] = await tooltip(chart)
      expect([month, label]).toEqual(["Jan 25", series])
      await expect(jan).toHaveAttribute(
        "aria-label",
        new RegExp(`^Jan 25, ${series}: ${escapeRegExp(value)}`),
      )
      const table = page.getByRole("table", { name: new RegExp(`^Data Grafik ${series} `) })
      await expect(table.getByRole("row").nth(1)).toContainText(`Jan 25${value}`)

      await page.keyboard.press("ArrowRight")
      await expect(chart.getByRole("img", { name: /^Feb 25, / })).toBeFocused()
      expect((await tooltip(chart))[0]).toBe("Feb 25")
      await page.keyboard.press("End")
      await expect(chart.getByRole("img", { name: /^Des 25, / })).toBeFocused()
      const [, , decValue] = await tooltip(chart)
      await expect(table.getByRole("row").last()).toContainText(`Des 25${decValue}`)

      await page.keyboard.press("Escape")
      await expect(chart.locator('[data-slot="chart-tooltip"]')).toHaveCount(0)
      await expect(chart.getByRole("img", { name: /^Des 25, / })).toBeFocused()

      // Tab leaves the chart
      await page.keyboard.press("Tab")
      expect(await chart.evaluate((el) => el.contains(document.activeElement))).toBe(false)
      await page.keyboard.press("Shift+Tab")
      await expect(chart.getByRole("img", { name: /^Des 25, / })).toBeFocused()

      // The hidden table adds no scroll
      const extent = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        height: document.documentElement.scrollHeight,
      }))
      expect(extent).toEqual({ width: 320, height: 640 })
    })
  })
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
