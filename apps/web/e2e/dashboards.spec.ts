import { readFile } from "node:fs/promises"
import type { Page } from "@playwright/test"
import { test as base, expect, savedTokens } from "./fixtures"
import { call } from "./support/api"
import {
  createClient,
  deactivateClient,
  deliveredInvoice,
  type SeedClient,
  setInvoiceDates,
  setInvoiceStatus,
  uniqueTag,
  wibDay,
} from "./support/finance"

// Assert visibility, never figures, totals move.

type Summary = {
  totalRevenue: string
  totalInvoices: number
  totalQuotationsRejected: number
  invoiceStatuses: { status: string; label: string; count: number }[]
}

const test = base.extend<{ admin: string; client: SeedClient }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured argument
  admin: async ({}, use) => use(savedTokens("superadmin").token),
  client: async ({ admin }, use) => {
    const client = await createClient(admin, uniqueTag())
    await use(client)
    await deactivateClient(admin, client.id)
  },
})

const FINANCIAL_CARDS = [
  "Total Pendapatan (DPP)",
  "Total Pengeluaran",
  "Total Laba Bersih",
  "Total PPN",
  "Total Invoice",
  "Total Purchase Order Aktif",
] as const

const OPERATIONAL_CARDS = [
  "Total Quotation",
  "Total Quotation Ditolak",
  "Total Purchase Order Aktif",
] as const

// Linked cards are buttons.
const card = (page: Page, label: string) =>
  page.getByRole("button").filter({ has: page.getByText(label, { exact: true }) })

async function openOverview(page: Page) {
  await page.goto("/")
  await expect(page.getByRole("heading", { name: "Dashboard Utama" })).toBeVisible()
  await expect(page.getByRole("region", { name: "Perlu Dikerjakan" })).toBeVisible()
}

const task = (page: Page, label: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: label }) })

test.describe("superadmin", () => {
  test("each task opens the invoices it counts", async ({ page, admin, client }) => {
    const late = await deliveredInvoice(admin, client)
    await setInvoiceDates(admin, late.id, wibDay(-40), wibDay(-10))
    await setInvoiceStatus(admin, late.id, "sent")
    const soon = await deliveredInvoice(admin, client)
    await setInvoiceDates(admin, soon.id, wibDay(), wibDay(7))
    for (const [label, box, shown, hidden] of [
      ["Invoice Terlambat Dibayar", "Cari nomor invoice atau klien...", late, soon],
      ["Invoice Segera Jatuh Tempo", "Cari invoice, klien, atau nomor...", soon, late],
    ] as const) {
      await openOverview(page)
      await task(page, label)
        .getByRole("link", { name: `Buka ${label}` })
        .click()
      await page.getByPlaceholder(box).fill(client.name)
      await expect(page.getByRole("link", { name: shown.invoiceNo, exact: true })).toBeVisible()
      await expect(page.getByRole("link", { name: hidden.invoiceNo, exact: true })).toHaveCount(0)
    }
  })

  test("the figures open on this year and each opens its rows", async ({ page }) => {
    const year = Number(wibDay().slice(0, 4))
    await page.goto("/dashboard-financial")
    for (const label of FINANCIAL_CARDS) await expect(card(page, label)).toBeVisible()
    await expect(page.getByText(`Tahun ${year}`, { exact: true })).toBeVisible()
    await expect(page.getByText(/^Dibandingkan dengan 1 Jan/)).toContainText(String(year - 1))
    await expect(card(page, "Total Invoice")).toContainText(/Naik|Turun|Tetap/)
    // Open bills would fake a drop.
    await expect(page.getByText(/baru dibandingkan setelah periodenya selesai/)).toBeVisible()
    await expect(card(page, "Total PPN")).not.toContainText(/Naik|Turun|Tetap/)
    await card(page, "Total PPN").click()
    await expect(page).toHaveURL(new RegExp(`status=paid.*createdFrom=${year}-01-01`))
    await page.goBack()
    await page.getByRole("region", { name: "Status Invoice" }).getByText("Terlambat").click()
    await expect(page).toHaveURL(/status=overdue/)
  })
})

test.describe("operational", () => {
  test.use({ session: "operational" })

  test("the tasks and figures leave money out", async ({ page, admin, client }) => {
    // An invoice exists, so zero means stripped.
    await deliveredInvoice(admin, client)
    const full = (await (await call("/dashboard/summary", { token: admin })).json()) as Summary
    expect(full.totalInvoices).toBeGreaterThan(0)

    const tasks = page.waitForResponse((r) => r.url().endsWith("/dashboard/tasks"))
    await openOverview(page)
    const rows = (await (await tasks).json()) as { key: string; amount?: string }[]
    expect(rows.map((r) => r.key)).toEqual(["notas_late", "lines_to_order", "notas_without_file"])
    expect(rows.every((r) => r.amount === undefined)).toBe(true)

    const summary = page.waitForResponse((r) => r.url().includes("/dashboard/summary"))
    await page.getByRole("link", { name: "Operasional", exact: true }).click()
    const stripped = (await (await summary).json()) as Summary
    expect(stripped.totalRevenue).toBe("0")
    expect(stripped.totalInvoices).toBe(0)
    expect(stripped.invoiceStatuses).toEqual([])
    for (const label of OPERATIONAL_CARDS) await expect(card(page, label)).toBeVisible()
    for (const label of FINANCIAL_CARDS.slice(0, 5)) {
      await expect(page.getByText(label, { exact: true })).toHaveCount(0)
    }
    await expect(page.getByRole("button", { name: "Ekspor Excel" })).toHaveCount(0)
  })

  test("a past year cuts the cards, and a card opens that year's rows", async ({ page }) => {
    const year = (await (
      await call("/dashboard/summary?from=2024-01-01&to=2025-01-01", {
        token: savedTokens("operational").token,
      })
    ).json()) as Summary
    await page.goto("/dashboard-operational")
    await page.getByRole("button", { name: "Filter" }).click()
    const dialog = page.getByRole("dialog", { name: "Filter Dashboard Operasional" })
    await dialog.getByRole("combobox").click()
    await page.getByRole("option", { name: "2024" }).click()
    await dialog.getByRole("button", { name: "Terapkan" }).click()
    await expect(page.getByText("Tahun 2024", { exact: true })).toBeVisible()
    const rejected = card(page, "Total Quotation Ditolak")
    await expect(rejected).toContainText(String(year.totalQuotationsRejected))
    await rejected.click()
    await expect(page).toHaveURL(/status=rejected.*from=2024-01-01.*to=2024-12-31/)
  })

  test("the export stays refused through the API", async () => {
    const res = await call("/dashboard/export.xlsx", { token: savedTokens("operational").token })
    expect(res.status).toBe(403)
  })

  test("the operational dashboard lists every quotation and PO status", async ({ page }) => {
    await page.goto("/dashboard-operational")
    await expect(page.getByRole("heading", { name: "Dashboard Operasional" })).toBeVisible()
    const quotations = page.getByRole("region", { name: "Status Quotation" })
    const orders = page.getByRole("region", { name: "Status Purchase Order" })
    for (const label of ["Draf", "Dikirim", "Revisi", "Disetujui", "Ditolak", "Dibatalkan"]) {
      await expect(quotations.getByText(label, { exact: true })).toBeVisible()
    }
    await expect(orders.getByText("Dibatalkan", { exact: true })).toBeVisible()
    await expect(page.getByRole("region", { name: "Status Invoice" })).toHaveCount(0)
  })
})

test.describe("finance", () => {
  test.use({ session: "finance" })

  test("finance downloads the dashboard workbook", async ({ page }) => {
    // Headless Chromium lacks save dialog.
    await page.addInitScript(() => {
      Object.defineProperty(window, "showSaveFilePicker", { value: undefined })
    })
    await page.goto("/dashboard-financial")
    const download = page.waitForEvent("download")
    await page.getByRole("button", { name: "Ekspor Excel" }).click()
    const file = await download
    expect(file.suggestedFilename()).toBe(`dashboard-export-${new Date().getFullYear()}.xlsx`)
    expect(await file.failure()).toBeNull()
    // XLSX is a zip.
    expect((await readFile(await file.path())).subarray(0, 2).toString()).toBe("PK")
  })

  test("Invoice Terkini shows five rows and never a cancelled one (DASH-6)", async ({
    page,
    admin,
    client,
  }) => {
    test.slow()
    const filed = []
    for (let i = 0; i < 6; i++) filed.push(await deliveredInvoice(admin, client))
    const newest = filed[filed.length - 1]
    await setInvoiceStatus(admin, newest.id, "cancelled", "Uji dashboard")

    await page.goto("/dashboard-financial")
    await expect(page.getByRole("heading", { name: "Dashboard Finansial" })).toBeVisible()
    const statuses = page.getByRole("region", { name: "Status Invoice" })
    for (const label of ["Draf", "Dikirim", "Terlambat", "Dibayar", "Dibatalkan"]) {
      await expect(statuses.getByText(label, { exact: true })).toBeVisible()
    }

    const table = page.getByRole("table").filter({ hasText: "Nomor Invoice" })
    const rows = table.locator("tbody tr")
    await expect(rows).toHaveCount(5)
    await expect(table.getByText("Dibatalkan", { exact: true })).toHaveCount(0)
    await expect(table.getByText(newest.invoiceNo, { exact: true })).toHaveCount(0)
  })
})

test.describe("financial chart", () => {
  test("Laba Bersih draws the paid line beside the delivered one", async ({ page }) => {
    await page.goto("/dashboard-financial")
    await expect(page.getByRole("heading", { name: "Dashboard Finansial" })).toBeVisible()
    const legend = page.getByRole("list", { name: "Keterangan grafik" })
    await expect(legend).toHaveCount(0)

    await page.getByRole("button", { name: "Laba Bersih", exact: true }).click()
    await expect(page.getByRole("button", { name: "Laba Bersih", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    await expect(legend.getByRole("listitem")).toHaveText([
      "Laba Bersih (Lunas)",
      "Laba Bersih + PO Terkirim",
    ])
    await expect(
      page.getByRole("group", {
        name: "Grafik Laba Bersih dibanding Laba Bersih + PO Terkirim per periode",
      }),
    ).toBeVisible()

    // Other tabs keep one line.
    await page.getByRole("button", { name: "PPN", exact: true }).click()
    await expect(legend).toHaveCount(0)
    await expect(page.getByRole("group", { name: "Grafik PPN per periode" })).toBeVisible()
  })
})
