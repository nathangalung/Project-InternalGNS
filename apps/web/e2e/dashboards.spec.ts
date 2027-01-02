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
const SALES_CARDS = [
  "Nilai Penjualan",
  "Margin Estimasi",
  "Quotation Disetujui",
  "Purchase Order",
] as const

const OPERATIONS = "/dashboard/operations"
const FINANCE = "/dashboard/finance"
const RANKINGS = "/dashboard/rankings"

// The part that follows the dates.
const figures = (page: Page) =>
  page.getByRole("region", { name: /^(Kinerja Penjualan|Hasil Keuangan|Top 5)/ })

// A card opens rows, a tab does not.
const card = (page: Page, label: string) =>
  figures(page)
    .getByRole("button")
    .filter({ has: page.getByText(label, { exact: true }) })
    .first()

async function setDays(page: Page, from: string, to: string) {
  await page.getByLabel("Tanggal Mulai").fill(from)
  await page.getByLabel("Tanggal Selesai").fill(to)
  await expect(page).toHaveURL(new RegExp(`from=${from}&to=${to}`))
}

const task = (page: Page, label: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: label }) })

test.describe("superadmin", () => {
  test("any past days can be picked, and open their own bills", async ({ page, admin, client }) => {
    const last = Number(wibDay().slice(0, 4)) - 1
    const invoice = await deliveredInvoice(admin, client)
    await setInvoiceDates(admin, invoice.id, `${last}-06-15`, `${last}-07-15`)
    await setInvoiceStatus(admin, invoice.id, "sent")
    await setInvoiceStatus(admin, invoice.id, "paid")
    await page.goto(FINANCE)
    await setDays(page, `${last}-06-10`, `${last}-06-20`)
    await page.reload()
    await expect(page.getByLabel("Tanggal Mulai")).toHaveValue(`${last}-06-10`)
    // As many days, right before.
    await expect(figures(page)).toContainText(
      `10 Jun ${last} sampai 20 Jun ${last}, dibandingkan dengan 30 Mei ${last} sampai 9 Jun ${last}.`,
    )
    await card(page, "Pendapatan").click()
    await expect(page).toHaveURL(new RegExp(`createdFrom=${last}-06-10.*createdTo=${last}-06-20`))
    await page.getByPlaceholder("Cari nomor invoice atau klien...").fill(invoice.invoiceNo)
    await expect(page.getByRole("row").filter({ hasText: invoice.invoiceNo })).toBeVisible()
    await page.goBack()
    await expect(page.getByLabel("Tanggal Selesai")).toHaveValue(`${last}-06-20`)
  })

  test("reversed days say why and keep the figures shown", async ({ page }) => {
    await page.goto(`${OPERATIONS}?from=2026-02-01&to=2026-02-28`)
    await page.getByLabel("Tanggal Selesai").fill("2026-01-15")
    await expect(page.getByText("Tanggal akhir tidak boleh sebelum tanggal awal.")).toBeVisible()
    await expect(page).toHaveURL(/to=2026-02-28/)
    await expect(figures(page)).toContainText("1 Feb 2026 sampai 28 Feb 2026")
  })

  test("each task opens the invoices it counts", async ({ page, admin, client }) => {
    const late = await deliveredInvoice(admin, client)
    await setInvoiceDates(admin, late.id, wibDay(-40), wibDay(-10))
    await setInvoiceStatus(admin, late.id, "sent")
    const soon = await deliveredInvoice(admin, client)
    await setInvoiceDates(admin, soon.id, wibDay(), wibDay(7))
    for (const [label, shown, hidden] of [
      ["Invoice Terlambat Dibayar", late, soon],
      ["Invoice Segera Jatuh Tempo", soon, late],
    ] as const) {
      await page.goto(FINANCE)
      await task(page, label)
        .getByRole("link", { name: `Buka ${label}` })
        .click()
      await page.getByPlaceholder("Cari nomor invoice atau klien...").fill(client.name)
      await expect(page.getByRole("link", { name: shown.invoiceNo, exact: true })).toBeVisible()
      await expect(page.getByRole("link", { name: hidden.invoiceNo, exact: true })).toHaveCount(0)
    }
  })

  test("each part shows its own figures and opens its rows", async ({ page, admin, client }) => {
    const open = await deliveredInvoice(admin, client)
    await setInvoiceStatus(admin, open.id, "sent")
    await page.goto(OPERATIONS)
    for (const label of SALES_CARDS) await expect(card(page, label)).toBeVisible()
    await card(page, "Nilai Penjualan").click()
    await expect(page).toHaveURL(new RegExp(`/purchase-orders\\?.*to=${wibDay()}`))

    await page.goto(FINANCE)
    for (const label of ["Saldo Hari Ini", "Piutang Jatuh Tempo", "Perkiraan Saldo"]) {
      await expect(page.getByText(label, { exact: true })).toBeVisible()
    }
    for (const label of MONEY_CARDS) await expect(card(page, label)).toBeVisible()
    // Open bills would fake a drop.
    await expect(page.getByText(/yang belum dibayar, jadi angkanya masih bisa naik/)).toBeVisible()
    await expect(card(page, "Laba Bersih")).not.toContainText(/Naik|Turun/)
    await page.getByRole("region", { name: "Status Invoice" }).getByText("Terlambat").click()
    await expect(page).toHaveURL(/status=overdue/)
  })

  test("the rankings name the client and its goods, and reorder", async ({
    page,
    admin,
    client,
  }) => {
    await deliveredInvoice(admin, client)
    await page.goto(RANKINGS)
    const clients = page.getByRole("region", { name: "Klien Teratas" })
    await expect(clients.getByRole("listitem").first()).toBeVisible()
    expect(await clients.getByRole("listitem").count()).toBeLessThanOrEqual(5)
    await expect(page.getByRole("region", { name: "Barang Teratas" })).toBeVisible()
    await page.getByRole("button", { name: "Jumlah PO", exact: true }).click()
    await expect(page).toHaveURL(/sort=po/)
    await expect(clients.getByRole("listitem").first()).toContainText(/\d PO/)
    await clients.getByRole("link").first().click()
    await expect(page).toHaveURL(/\/clients\/\d+$/)
    await page.goBack()
    await expect(page).toHaveURL(/sort=po/)
  })
})

test.describe("operational", () => {
  test.use({ session: "operational" })

  test("the page leaves invoices and paid money out", async ({ page, admin, client }) => {
    // An invoice exists, so 0 means stripped.
    await deliveredInvoice(admin, client)
    const full = (await (await call("/dashboard/summary", { token: admin })).json()) as Summary
    expect(full.totalInvoices).toBeGreaterThan(0)

    const tasks = page.waitForResponse((r) => r.url().endsWith("/dashboard/tasks"))
    const summary = page.waitForResponse((r) => r.url().includes("/dashboard/summary"))
    await page.goto(OPERATIONS)
    const rows = (await (await tasks).json()) as { key: string }[]
    expect(rows.map((r) => r.key)).toEqual([
      "quotations_unanswered",
      "purchases_late",
      "lines_to_order",
      "purchases_without_receipt",
    ])
    const stripped = (await (await summary).json()) as Summary
    expect(stripped.totalRevenue).toBe("0")
    expect(stripped.totalInvoices).toBe(0)
    expect(stripped.invoiceStatuses).toEqual([])
    for (const label of SALES_CARDS) await expect(card(page, label)).toBeVisible()
    for (const label of MONEY_CARDS) {
      await expect(page.getByText(label, { exact: true })).toHaveCount(0)
    }
    await page.goto(FINANCE)
    await expect(page.getByRole("heading", { name: "Dashboard Operasional" })).toBeVisible()
  })

  test("a card opens the rows of the picked days", async ({ page }) => {
    await page.goto(OPERATIONS)
    await setDays(page, "2025-03-05", "2025-04-10")
    await card(page, "Quotation Disetujui").click()
    await expect(page).toHaveURL(/status=accepted.*from=2025-03-05.*to=2025-04-10/)
  })

  test("the finance data stays refused through the API", async () => {
    const { token } = savedTokens("operational")
    for (const path of ["/dashboard/export.xlsx", "/dashboard/bills"]) {
      expect((await call(path, { token })).status, path).toBe(403)
    }
  })

  test("every quotation and PO status shows", async ({ page }) => {
    await page.goto(OPERATIONS)
    const quotations = page.getByRole("region", { name: "Status Quotation" })
    const orders = page.getByRole("region", { name: "Status Purchase Order" })
    for (const label of ["Draf", "Dikirim", "Revisi", "Disetujui", "Ditolak", "Dibatalkan"]) {
      await expect(quotations.getByText(label, { exact: true })).toBeVisible()
    }
    await expect(orders.getByText("Dibatalkan", { exact: true })).toBeVisible()
  })
})

test.describe("operational input", () => {
  test.use({ session: "operational_input" })

  test("no selling figure shows, and a forced measure is refused", async ({ page }) => {
    await page.goto(OPERATIONS)
    await expect(card(page, "Purchase Order")).toBeVisible()
    await expect(page.getByText(/Nilai Penjualan|Margin|Laba/)).toHaveCount(0)
    await page.goto(`${RANKINGS}?sort=profit`)
    await expect(page.getByRole("button", { name: "Jumlah PO", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    await expect(page.getByText(/Laba|Rp/)).toHaveCount(0)
    const { token } = savedTokens("operational_input")
    const path = "/dashboard/rankings?subject=client&sort=value&from=2026-01-01&to=2027-01-01"
    expect((await call(path, { token })).status).toBe(403)
  })
})

test.describe("finance", () => {
  test.use({ session: "finance" })

  test("finance downloads the workbook of the picked days", async ({ page }) => {
    // Headless Chromium lacks save dialog.
    await page.addInitScript(() => {
      Object.defineProperty(window, "showSaveFilePicker", { value: undefined })
    })
    await page.goto(`${FINANCE}?from=2026-03-01&to=2026-03-31`)
    const download = page.waitForEvent("download")
    await page.getByRole("button", { name: "Ekspor Excel" }).click()
    const file = await download
    expect(file.suggestedFilename()).toBe("dashboard-export-2026-03-01_2026-03-31.xlsx")
    expect(await file.failure()).toBeNull()
    // XLSX is a zip.
    expect((await readFile(await file.path())).subarray(0, 2).toString()).toBe("PK")
  })

  test("quotation work is not its own", async ({ page }) => {
    await page.goto(FINANCE)
    const statuses = page.getByRole("region", { name: "Status Invoice" })
    for (const label of ["Draf", "Dikirim", "Terlambat", "Dibayar", "Dibatalkan"]) {
      await expect(statuses.getByText(label, { exact: true })).toBeVisible()
    }
    await expect(page.getByRole("main").getByText(/Quotation/)).toHaveCount(0)
  })
})

test.describe("finance input", () => {
  test.use({ session: "finance_input" })

  test("only the work and the open bills show", async ({ page }) => {
    await page.goto(FINANCE)
    await expect(page.getByRole("region", { name: "Perlu Dikerjakan" })).toBeVisible()
    await expect(figures(page)).toHaveCount(0)
    await expect(page.getByText("Saldo Hari Ini")).toHaveCount(0)
    await expect(page.getByLabel("Tanggal Mulai")).toHaveCount(0)
  })
})

test("the net profit chart draws the paid and the delivered lines", async ({
  page,
  admin,
  client,
}) => {
  await deliveredInvoice(admin, client)
  await page.goto(FINANCE)
  await page.getByRole("button", { name: "Laba Bersih", exact: true }).click()
  await expect(page.getByRole("button", { name: "Laba Bersih", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  )
  await expect(
    page.getByRole("list", { name: "Keterangan grafik" }).getByRole("listitem"),
  ).toHaveText([/^Laba Bersih \d+ \w+ \d{4} sampai /, "Laba Bersih + PO Dikirim"])
  await expect(
    page.getByRole("group", {
      name: "Grafik Laba Bersih dibanding Laba Bersih + PO Dikirim per periode",
    }),
  ).toBeVisible()
})
