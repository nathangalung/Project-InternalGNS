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
  wibDay,
} from "./support/invoices"
import { uniqueTag } from "./support/unique-tag"

// Assert visibility, never figures, totals move.

type Summary = {
  totalRevenue: string
  totalInvoices: number
  totalQuotations: number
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

const MONEY_CARDS = ["Pendapatan", "Pengeluaran", "Laba Bersih"] as const
const SALES_CARDS = ["Quotation Dibuat", "Quotation Disetujui", "Purchase Order"] as const

// The figures part of the page.
const figures = (page: Page) => page.getByRole("region", { name: /^Kinerja / })

// A card opens rows, a tab does not.
const card = (page: Page, label: string) =>
  figures(page)
    .getByRole("button")
    .filter({ has: page.getByText(label, { exact: true }) })
    .first()

async function pick(page: Page, name: "Tahun" | "Bulan", option: string) {
  await page.getByRole("combobox", { name }).click()
  await page.getByRole("option", { name: option, exact: true }).click()
}

async function openOverview(page: Page) {
  await page.goto("/")
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible()
  await expect(page.getByRole("region", { name: "Perlu Dikerjakan" })).toBeVisible()
}

const task = (page: Page, label: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: label }) })

test.describe("superadmin", () => {
  test("last year stays one pick away, with its own bills", async ({ page, admin, client }) => {
    const last = Number(wibDay().slice(0, 4)) - 1
    const invoice = await deliveredInvoice(admin, client)
    await setInvoiceDates(admin, invoice.id, `${last}-06-15`, `${last}-07-15`)
    await setInvoiceStatus(admin, invoice.id, "sent")
    await setInvoiceStatus(admin, invoice.id, "paid")
    await page.goto("/")
    await expect(page.getByRole("heading", { name: `Kinerja ${last + 1}` })).toBeVisible()
    await pick(page, "Tahun", String(last))
    await expect(page).toHaveURL(`/?year=${last}`)
    await page.reload()
    await expect(page.getByRole("heading", { name: `Kinerja ${last}` })).toBeVisible()
    await card(page, "Pendapatan").click()
    await expect(page).toHaveURL(new RegExp(`createdFrom=${last}-01-01.*createdTo=${last}-12-31`))
    await page.getByPlaceholder("Cari nomor invoice atau klien...").fill(invoice.invoiceNo)
    await expect(page.getByRole("row").filter({ hasText: invoice.invoiceNo })).toBeVisible()
  })

  test("each task opens the invoices it counts", async ({ page, admin, client }) => {
    const late = await deliveredInvoice(admin, client)
    await setInvoiceDates(admin, late.id, wibDay(-40), wibDay(-10))
    await setInvoiceStatus(admin, late.id, "sent")
    const soon = await deliveredInvoice(admin, client)
    await setInvoiceDates(admin, soon.id, wibDay(), wibDay(7))
    for (const [label, box, shown, hidden] of [
      ["Invoice Terlambat Dibayar", "Cari nomor invoice atau klien...", late, soon],
      ["Invoice Segera Jatuh Tempo", "Cari nomor invoice atau klien...", soon, late],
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
    await page.goto("/")
    for (const label of [...MONEY_CARDS, ...SALES_CARDS]) {
      await expect(card(page, label)).toBeVisible()
    }
    await expect(page.getByRole("heading", { name: `Kinerja ${year}` })).toBeVisible()
    await expect(page.getByText(/Pembanding adalah 1 Jan/)).toContainText(String(year - 1))
    // Open bills would fake a drop.
    await expect(page.getByText(/baru dibandingkan setelah periodenya selesai/)).toBeVisible()
    await expect(card(page, "Laba Bersih")).not.toContainText(/Naik|Turun|Sebelumnya/)
    await card(page, "Laba Bersih").click()
    await expect(page).toHaveURL(new RegExp(`status=paid.*createdFrom=${year}-01-01`))
    await page.goBack()
    await page.getByRole("region", { name: "Status Invoice" }).getByText("Terlambat").click()
    await expect(page).toHaveURL(/status=overdue/)
  })
})

test.describe("operational", () => {
  test.use({ session: "operational" })

  test("the tasks and figures leave money out", async ({ page, admin, client }) => {
    // An invoice exists, so 0 means stripped.
    await deliveredInvoice(admin, client)
    const full = (await (await call("/dashboard/summary", { token: admin })).json()) as Summary
    expect(full.totalInvoices).toBeGreaterThan(0)

    const tasks = page.waitForResponse((r) => r.url().endsWith("/dashboard/tasks"))
    const summary = page.waitForResponse((r) => r.url().includes("/dashboard/summary"))
    await openOverview(page)
    const rows = (await (await tasks).json()) as { key: string; amount?: string }[]
    expect(rows.map((r) => r.key)).toEqual([
      "purchases_late",
      "lines_to_order",
      "purchases_without_receipt",
    ])
    expect(rows.every((r) => r.amount === undefined)).toBe(true)

    const stripped = (await (await summary).json()) as Summary
    expect(stripped.totalRevenue).toBe("0")
    expect(stripped.totalInvoices).toBe(0)
    expect(stripped.invoiceStatuses).toEqual([])
    for (const label of SALES_CARDS) await expect(card(page, label)).toBeVisible()
    for (const label of MONEY_CARDS) {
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
    await page.goto("/")
    await pick(page, "Tahun", "2024")
    await expect(page.getByRole("heading", { name: "Kinerja 2024" })).toBeVisible()
    await expect(card(page, "Quotation Dibuat")).toContainText(
      year.totalQuotations.toLocaleString("id-ID"),
    )
    await card(page, "Quotation Disetujui").click()
    await expect(page).toHaveURL(/status=accepted.*from=2024-01-01.*to=2024-12-31/)
  })

  test("all years leave the month out", async ({ page }) => {
    await page.goto("/?month=3")
    await pick(page, "Tahun", "Semua Tahun")
    await expect(page).toHaveURL(/\/\?year=all$/)
    await expect(page.getByRole("combobox", { name: "Bulan" })).toBeDisabled()
  })

  test("the export stays refused through the API", async () => {
    const res = await call("/dashboard/export.xlsx", { token: savedTokens("operational").token })
    expect(res.status).toBe(403)
  })

  test("every quotation and PO status shows", async ({ page }) => {
    await page.goto("/")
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
    await page.goto("/")
    const download = page.waitForEvent("download")
    await page.getByRole("button", { name: "Ekspor Excel" }).click()
    const file = await download
    expect(file.suggestedFilename()).toBe(`dashboard-export-${new Date().getFullYear()}.xlsx`)
    expect(await file.failure()).toBeNull()
    // XLSX is a zip.
    expect((await readFile(await file.path())).subarray(0, 2).toString()).toBe("PK")
  })

  test("the period stays in the URL and survives the back button", async ({ page }) => {
    await page.goto("/")
    const statuses = page.getByRole("region", { name: "Status Invoice" })
    for (const label of ["Draf", "Dikirim", "Terlambat", "Dibayar", "Dibatalkan"]) {
      await expect(statuses.getByText(label, { exact: true })).toBeVisible()
    }
    // Quotation work is not its own.
    await expect(page.getByRole("region", { name: "Status Quotation" })).toHaveCount(0)
    await pick(page, "Bulan", "Maret")
    await expect(page).toHaveURL(/\/\?month=3$/)
    await statuses.getByRole("button", { name: /Dibayar/ }).click()
    await expect(page).toHaveURL(/\/invoices\?/)
    await page.goBack()
    await expect(page.getByRole("heading", { name: /^Kinerja Maret/ })).toBeVisible()
  })
})

test.describe("finance input", () => {
  test.use({ session: "finance_input" })

  test("only the work shows, no figures", async ({ page }) => {
    await openOverview(page)
    await expect(figures(page)).toHaveCount(0)
    await expect(page.getByRole("combobox", { name: "Tahun" })).toHaveCount(0)
  })
})

test("the net profit chart draws the paid and the delivered lines", async ({
  page,
  admin,
  client,
}) => {
  await deliveredInvoice(admin, client)
  await page.goto("/")
  await page.getByRole("button", { name: "Laba Bersih", exact: true }).click()
  await expect(page.getByRole("button", { name: "Laba Bersih", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  )
  await expect(
    page.getByRole("list", { name: "Keterangan grafik" }).getByRole("listitem"),
  ).toHaveText([/^Laba Bersih \d{4}$/, "Laba Bersih + PO Dikirim"])
  await expect(
    page.getByRole("group", {
      name: "Grafik Laba Bersih dibanding Laba Bersih + PO Dikirim per periode",
    }),
  ).toBeVisible()
})
