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
  "Total Invoice Dibayar",
] as const

const COMMON_CARDS = [
  "Total Quotation",
  "Total Quotation Ditolak",
  "Total Purchase Order Aktif",
] as const

const CHART_TABS = ["Quotation", "Invoice", "Pendapatan (DPP)", "Laba Bersih", "PPN"] as const

// Linked cards are buttons.
async function expectLinked(page: Page, label: string, linked: boolean) {
  await expect(page.getByText(label, { exact: true })).toBeVisible()
  const button = page.getByRole("button").filter({ has: page.getByText(label, { exact: true }) })
  await expect(button).toHaveCount(linked ? 1 : 0)
}

async function openOverview(page: Page) {
  await page.goto("/")
  await expect(page.getByRole("heading", { name: "Dashboard Utama" })).toBeVisible()
  await expect(page.getByText("Total Quotation", { exact: true })).toBeVisible()
}

test.describe("superadmin", () => {
  test("the overview shows every figure, tab and link", async ({ page }) => {
    await openOverview(page)
    for (const label of [...FINANCIAL_CARDS, ...COMMON_CARDS]) await expectLinked(page, label, true)
    for (const name of CHART_TABS) {
      await expect(
        page.getByRole("button", { name, exact: true, pressed: name === "Quotation" }),
      ).toBeVisible()
    }
    await expect(page.getByRole("button", { name: "Ekspor Excel" })).toBeVisible()
    await page.getByRole("button").filter({ hasText: "Total Purchase Order Aktif" }).click()
    await expect(page).toHaveURL(/\/purchase-orders\?status=PENDING/)
  })

  test("a year cuts the cards, and a card opens that year's rows", async ({ page, admin }) => {
    await openOverview(page)
    const year = await (
      await call("/dashboard/summary?from=2024-01-01&to=2025-01-01", { token: admin })
    ).json()
    await page.getByRole("button", { name: "Periode: Semua Tahun" }).click()
    await page.getByRole("menuitemradio", { name: "Tahun 2024" }).click()
    const card = page.getByRole("button").filter({ hasText: "Total Quotation Ditolak" })
    await expect(card).toContainText(String((year as Summary).totalQuotationsRejected))
    await expect(page.getByRole("heading", { name: "Tren Performa 2024" })).toBeVisible()
    await card.click()
    await expect(page).toHaveURL(/status=rejected.*from=2024-01-01.*to=2024-12-31/)
  })

  test("each Tinjau opens the invoices its alert counts", async ({ page, admin, client }) => {
    const late = await deliveredInvoice(admin, client)
    await setInvoiceDates(admin, late.id, wibDay(-40), wibDay(-10))
    await setInvoiceStatus(admin, late.id, "sent")
    const soon = await deliveredInvoice(admin, client)
    await setInvoiceDates(admin, soon.id, wibDay(), wibDay(7))
    for (const [name, shown, hidden] of [
      ["Tinjau invoice terlambat", late, soon],
      ["Tinjau invoice segera jatuh tempo", soon, late],
    ] as const) {
      await page.goto("/dashboard-financial")
      await page.getByRole("link", { name }).click()
      await page.getByPlaceholder("Cari invoice, klien, atau nomor...").fill(client.name)
      await expect(page.getByRole("link", { name: shown.invoiceNo, exact: true })).toBeVisible()
      await expect(page.getByRole("link", { name: hidden.invoiceNo, exact: true })).toHaveCount(0)
    }
  })
})

test.describe("operational", () => {
  test.use({ session: "operational" })

  test("the overview hides every financial figure, in the page and the payload", async ({
    page,
    admin,
    client,
  }) => {
    // An invoice exists, so zero means stripped.
    await deliveredInvoice(admin, client)
    const full = (await (await call("/dashboard/summary", { token: admin })).json()) as Summary
    expect(full.totalInvoices).toBeGreaterThan(0)

    const summary = page.waitForResponse((r) => r.url().includes("/dashboard/summary"))
    await openOverview(page)
    const stripped = (await (await summary).json()) as Summary
    expect(stripped.totalRevenue).toBe("0")
    expect(stripped.totalInvoices).toBe(0)
    expect(stripped.invoiceStatuses).toEqual([])

    for (const label of FINANCIAL_CARDS) {
      await expect(page.getByText(label, { exact: true })).toHaveCount(0)
    }
    for (const label of COMMON_CARDS) await expectLinked(page, label, true)
    await expect(page.getByRole("button", { name: "Quotation", exact: true })).toBeVisible()
    for (const name of CHART_TABS.slice(1)) {
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0)
    }
    await expect(page.getByRole("button", { name: "Ekspor Excel" })).toHaveCount(0)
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

  test("overview cards only link to pages finance can open (DASH-5)", async ({ page }) => {
    await openOverview(page)
    // Finance head reads quotations and POs.
    for (const label of [...FINANCIAL_CARDS, ...COMMON_CARDS]) await expectLinked(page, label, true)
    await page.getByRole("button").filter({ hasText: "Total Invoice Dibayar" }).click()
    await expect(page).toHaveURL(/\/invoices\?status=paid$/)
    await expect(page.getByRole("heading", { name: "Catatan Penjualan" })).toBeVisible()
  })

  test("finance downloads the dashboard workbook", async ({ page }) => {
    // Headless Chromium lacks save dialog.
    await page.addInitScript(() => {
      Object.defineProperty(window, "showSaveFilePicker", { value: undefined })
    })
    await openOverview(page)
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
