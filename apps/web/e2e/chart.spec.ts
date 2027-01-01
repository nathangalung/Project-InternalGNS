import type { Locator, Page } from "@playwright/test"
import { expect, test } from "./fixtures"

// Compare values within the page only.

const SCREENS = [
  { session: "operational", series: "Quotation" },
  { session: "finance", series: "Pendapatan" },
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

for (const { session, series } of SCREENS) {
  test.describe(`as ${session}`, () => {
    test.use({ session })
    test("the trend chart reads each value by keyboard", async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 })
      await page.goto(`/?year=${YEAR}`)
      const panel = chartPanel(page, new RegExp(`^${series} per Bulan ${YEAR}$`))
      const chart = panel.getByRole("group", { name: /^Grafik / })
      await expect(chart).toBeVisible()

      // A single tab stop, first month
      await (series === "Quotation"
        ? page.getByRole("button", { name: /^Purchase Order/ })
        : panel.getByRole("button").last()
      ).focus()
      await page.keyboard.press("Tab")
      const jan = chart.getByRole("img", { name: new RegExp(`^Jan, ${series}: `) })
      await expect(jan).toBeFocused()
      await expect(jan.locator("circle").first()).toHaveCSS("opacity", "1")

      const [month, label, value] = await tooltip(chart)
      expect([month, label]).toEqual(["Jan", series])
      await expect(jan).toHaveAttribute(
        "aria-label",
        new RegExp(`^Jan, ${series}: ${escapeRegExp(value)}`),
      )
      const table = page.getByRole("table", { name: new RegExp(`^Data Grafik ${series} `) })
      await expect(table.getByRole("row").nth(1)).toContainText(`Jan${value}`)

      await page.keyboard.press("ArrowRight")
      await expect(chart.getByRole("img", { name: /^Feb, / })).toBeFocused()
      expect((await tooltip(chart))[0]).toBe("Feb")
      await page.keyboard.press("End")
      await expect(chart.getByRole("img", { name: /^Des, / })).toBeFocused()
      const [, , decValue] = await tooltip(chart)
      await expect(table.getByRole("row").last()).toContainText(`Des${decValue}`)

      await page.keyboard.press("Escape")
      await expect(chart.locator('[data-slot="chart-tooltip"]')).toHaveCount(0)
      await expect(chart.getByRole("img", { name: /^Des, / })).toBeFocused()

      // Tab leaves the chart
      await page.keyboard.press("Tab")
      expect(await chart.evaluate((el) => el.contains(document.activeElement))).toBe(false)
      await page.keyboard.press("Shift+Tab")
      await expect(chart.getByRole("img", { name: /^Des, / })).toBeFocused()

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
