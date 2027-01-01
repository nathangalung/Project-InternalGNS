import { readFile } from "node:fs/promises"
import type { Page } from "@playwright/test"
import { test as base, expect, savedTokens } from "./fixtures"
import { call } from "./support/api"
import {
  createClient,
  deactivateClient,
  deliveredInvoice,
  moveClientNpwp,
  patchInvoiceDates,
  type SeedClient,
  type SeedInvoice,
  setInvoiceDates,
  setInvoiceStatus,
  wibDay,
} from "./support/invoices"
import { uniqueTag } from "./support/unique-tag"

// Each test files its own invoice.

const test = base.extend<{ admin: string; client: SeedClient; invoice: SeedInvoice }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured argument
  admin: async ({}, use) => use(savedTokens("superadmin").token),
  client: async ({ admin }, use) => {
    const client = await createClient(admin, uniqueTag())
    await use(client)
    await deactivateClient(admin, client.id)
  },
  invoice: async ({ admin, client }, use) => use(await deliveredInvoice(admin, client)),
})

test.use({ session: "finance" })

const ACTIONS = ["Tandai Dikirim", "Batalkan Invoice"] as const

function statusBar(page: Page) {
  return page.getByRole("region", { name: "Status Invoice" })
}

function payment(page: Page) {
  return page.getByRole("region", { name: "Pembayaran" })
}

// Exactly these status buttons.
async function expectActions(page: Page, offered: readonly string[]) {
  const bar = statusBar(page)
  for (const name of [...ACTIONS, "Terbitkan Pengganti", "Terlambat"]) {
    const button = bar.getByRole("button", { name, exact: true })
    if (offered.includes(name)) await expect(button).toBeVisible()
    else await expect(button).toHaveCount(0)
  }
}

async function openInvoice(page: Page, inv: Pick<SeedInvoice, "quotationId" | "invoiceNo">) {
  await page.goto(`/invoices/${inv.quotationId}`)
  await expect(page.getByRole("heading", { name: `Invoice ${inv.invoiceNo}` })).toBeVisible()
}

// Stub the PDF, CI has no lualatex.
async function stubInvoicePdf(page: Page, invoiceId: number): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined })
  })
  await page.route(`**/api/v1/invoices/${invoiceId}/pdf`, async (route) => {
    const response = await route.fetch()
    await route.fulfill({
      response,
      status: 200,
      contentType: "application/pdf",
      body: "%PDF-1.7\n%%EOF\n",
    })
  })
}

// Confirm the open step's dialog.
async function confirm(page: Page, title: string, submit: string) {
  const dialog = page.getByRole("dialog", { name: title })
  await dialog.getByRole("button", { name: submit, exact: true }).click()
  await expect(dialog).toBeHidden()
}

test("finance finds a new invoice in the list and opens it", async ({ page, client, invoice }) => {
  await page.goto("/invoices")
  await page.getByPlaceholder("Cari nomor invoice atau klien...").fill(client.name)
  const row = page.getByRole("row").filter({ hasText: invoice.invoiceNo })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText("Draf")
  await row.getByRole("link", { name: invoice.invoiceNo }).click()
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoice.quotationId}$`))
  await expect(page.getByRole("heading", { name: `Invoice ${invoice.invoiceNo}` })).toBeVisible()
})

test("finance reads the header from the invoice alone", async ({ page, client, invoice }) => {
  const forbidden: string[] = []
  page.on("response", (res) => {
    if (res.status() === 403) forbidden.push(res.url())
  })
  await openInvoice(page, invoice)
  const header = page.locator("main")
  await expect(header.getByText(`No. PO ${invoice.poNumber}`)).toBeVisible()
  // Only Ringkasan Klien names the client.
  await expect(header.getByRole("link", { name: client.name })).toHaveCount(1)
  // Finance head reads the quotation and PO.
  await expect(header.getByRole("link", { name: invoice.quotationNo }).first()).toBeVisible()
  await expect(page.getByText("Tali Tambat E2E")).toBeVisible()
  expect(forbidden).toEqual([])
})

test("a draft is sent, then paid with a proof, and locks", async ({ page, admin, invoice }) => {
  await openInvoice(page, invoice)

  await test.step("a draft offers only send and cancel", async () => {
    await expect(statusBar(page).getByText("Draf", { exact: true })).toBeVisible()
    await expectActions(page, ["Tandai Dikirim", "Batalkan Invoice"])
  })

  await test.step("mark it sent", async () => {
    await statusBar(page).getByRole("button", { name: "Tandai Dikirim" }).click()
    await confirm(page, "Tandai Invoice Dikirim", "Tandai Dikirim")
    await expect(page.getByText("Invoice ditandai Dikirim.")).toBeVisible()
    await expect(statusBar(page).getByText("Dikirim", { exact: true })).toBeVisible()
    await expectActions(page, ["Batalkan Invoice"])
  })

  await test.step("mark it paid with a proof", async () => {
    await payment(page).getByRole("button", { name: "Catat Pembayaran" }).click()
    const dialog = page.getByRole("dialog", { name: "Catat Pembayaran" })
    await dialog.getByLabel("Bukti Pembayaran").setInputFiles({
      name: "bukti-transfer.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n%e2e payment proof\n%%EOF\n"),
    })
    await dialog.getByRole("button", { name: "Simpan" }).click()
    await expect(page.getByText("Pembayaran dicatat. Invoice lunas.")).toBeVisible()
  })

  await test.step("a paid invoice is final", async () => {
    await expect(statusBar(page).getByText("Dibayar", { exact: true })).toBeVisible()
    await expect(statusBar(page).getByText(/^Dibayar pada /)).toBeVisible()
    await expectActions(page, [])
    const dates = page.getByRole("region", { name: "Tanggal dan Jatuh Tempo" })
    await expect(dates.getByText("Tanggal Invoice", { exact: true })).toBeVisible()
    await expect(dates.getByRole("textbox")).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Simpan Tanggal" })).toHaveCount(0)
  })

  await test.step("the history keeps both steps and the proof", async () => {
    await expect(page.getByText("Draf menjadi Dikirim")).toBeVisible()
    await expect(page.getByText("Dikirim menjadi Dibayar")).toBeVisible()
    await page.getByRole("button", { name: "Lihat bukti pembayaran" }).click()
    const proof = page.getByRole("dialog", { name: "Bukti Pembayaran" })
    await expect(proof.locator("iframe, img").first()).toBeVisible()
    await proof.getByRole("button", { name: "Tutup" }).first().click()
  })

  await test.step("the server stored the payment", async () => {
    const res = await call(`/invoices/${invoice.id}`, { token: admin })
    const stored = (await res.json()) as {
      status: string
      paidAt?: string
      paymentProofKey?: string
    }
    expect(stored.status).toBe("paid")
    expect(stored.paidAt).toBeTruthy()
    expect(stored.paymentProofKey).toMatch(new RegExp(`^invoices/${invoice.id}/payment/`))
    // The server enforces the lock too.
    const moved = await patchInvoiceDates(admin, invoice.id, wibDay(), wibDay(30))
    expect(moved.status).toBe(422)
  })
})

test("dates save in order and a due date before the invoice date is refused", async ({
  page,
  admin,
  invoice,
}) => {
  await openInvoice(page, invoice)
  const issued = page.getByRole("textbox", { name: "Tanggal Invoice" })
  const due = page.getByRole("textbox", { name: "Jatuh Tempo" })
  const saveDates = page.getByRole("button", { name: "Simpan Tanggal" })

  await test.step("the page refuses a due date before the invoice date", async () => {
    await issued.fill(wibDay(-5))
    await due.fill(wibDay(-10))
    await expect(
      page.getByText("Tanggal jatuh tempo tidak boleh sebelum tanggal invoice."),
    ).toBeVisible()
    await expect(saveDates).toBeDisabled()
  })

  await test.step("so does the API", async () => {
    const res = await patchInvoiceDates(admin, invoice.id, wibDay(-5), wibDay(-10))
    expect(res.status).toBe(422)
    const body = (await res.json()) as { fields?: Record<string, string> }
    expect(body.fields?.dueDate).toBe("Tanggal jatuh tempo tidak boleh sebelum tanggal invoice.")
  })

  await test.step("an ordered pair saves", async () => {
    await due.fill(wibDay(25))
    await saveDates.click()
    await expect(page.getByText("Tanggal invoice disimpan.")).toBeVisible()
    const res = await call(`/invoices/${invoice.id}`, { token: admin })
    const stored = (await res.json()) as { invoiceDate: string; dueDate: string }
    expect(stored.invoiceDate.slice(0, 10)).toBe(wibDay(-5))
    expect(stored.dueDate.slice(0, 10)).toBe(wibDay(25))
  })
})

test("a past-due invoice reads as late and still takes a payment", async ({
  page,
  admin,
  invoice,
}) => {
  await setInvoiceDates(admin, invoice.id, wibDay(-40), wibDay(-10))
  await setInvoiceStatus(admin, invoice.id, "sent")
  await openInvoice(page, invoice)

  const bar = statusBar(page)
  await expect(bar.getByText("Terlambat", { exact: true })).toBeVisible()
  await expect(
    bar.getByText("Terlambat ditentukan otomatis dari tanggal jatuh tempo."),
  ).toBeVisible()
  // Terlambat is derived, never picked.
  await expectActions(page, ["Batalkan Invoice"])

  await payment(page).getByRole("button", { name: "Catat Pembayaran" }).click()
  await confirm(page, "Catat Pembayaran", "Simpan")
  await expect(bar.getByText("Dibayar", { exact: true })).toBeVisible()
  await expectActions(page, [])
})

test("cancelling needs a reason, then the replacement is issued", async ({ page, invoice }) => {
  const reason = "Salah alamat penagihan"
  await openInvoice(page, invoice)

  let replacementNo = ""
  await test.step("an empty reason is refused in place", async () => {
    await statusBar(page).getByRole("button", { name: "Batalkan Invoice" }).click()
    const dialog = page.getByRole("dialog", { name: "Batalkan Invoice" })
    await dialog.getByRole("button", { name: "Batalkan Invoice", exact: true }).click()
    await expect(dialog.getByText("Alasan pembatalan wajib diisi.")).toBeVisible()
    await expect(dialog.getByLabel("Alasan Pembatalan")).toBeFocused()
  })

  await test.step("a reason cancels and leaves the replacement for later", async () => {
    const dialog = page.getByRole("dialog", { name: "Batalkan Invoice" })
    await dialog.getByLabel("Alasan Pembatalan").fill(reason)
    await confirm(page, "Batalkan Invoice", "Batalkan Invoice")
    await expect(
      page.getByText(
        "Invoice dibatalkan. Perbaiki PO melalui Ubah PO bila perlu, lalu terbitkan invoice pengganti.",
      ),
    ).toBeVisible()
    await expect(page.getByRole("heading", { name: `Invoice ${invoice.invoiceNo}` })).toBeVisible()
    await expect(statusBar(page).getByText("Dibatalkan", { exact: true })).toBeVisible()
    await expectActions(page, ["Terbitkan Pengganti"])
  })

  await test.step("issuing the replacement lands on it", async () => {
    await statusBar(page).getByRole("button", { name: "Terbitkan Pengganti" }).click()
    await confirm(page, "Terbitkan Invoice Pengganti", "Terbitkan Pengganti")
    const toast = page.getByText(/^Invoice pengganti (.+) diterbitkan\.$/)
    await expect(toast).toBeVisible()
    replacementNo = /^Invoice pengganti (.+) diterbitkan\.$/.exec(
      (await toast.textContent()) ?? "",
    )?.[1] as string
    expect(replacementNo).not.toBe(invoice.invoiceNo)
    await expect(page.getByRole("heading", { name: `Invoice ${replacementNo}` })).toBeVisible()
    await expect(statusBar(page).getByText("Draf", { exact: true })).toBeVisible()
    await expect(
      page.getByText(`Dibuat sebagai Draf, pengganti ${invoice.invoiceNo}`),
    ).toBeVisible()
    await expectActions(page, ["Tandai Dikirim", "Batalkan Invoice"])
  })

  await test.step("the original is cancelled and points forward", async () => {
    await statusBar(page).getByRole("link", { name: invoice.invoiceNo }).click()
    await expect(page.getByRole("heading", { name: `Invoice ${invoice.invoiceNo}` })).toBeVisible()
    const bar = statusBar(page)
    await expect(bar.getByText("Dibatalkan", { exact: true })).toBeVisible()
    await expect(bar.getByText(`Dibatalkan. Alasan: ${reason}`)).toBeVisible()
    await expectActions(page, [])
    await bar.getByRole("link", { name: "invoice pengganti" }).click()
    await expect(page.getByRole("heading", { name: `Invoice ${replacementNo}` })).toBeVisible()
  })
})

test("a cancelled invoice without a replacement offers to issue it", async ({
  page,
  admin,
  invoice,
}) => {
  await setInvoiceStatus(admin, invoice.id, "cancelled", "Dibatalkan lewat API")
  await openInvoice(page, invoice)
  await expectActions(page, ["Terbitkan Pengganti"])

  await statusBar(page).getByRole("button", { name: "Terbitkan Pengganti" }).click()
  await confirm(page, "Terbitkan Invoice Pengganti", "Terbitkan Pengganti")
  await expect(page.getByText(/^Invoice pengganti .+ diterbitkan\.$/)).toBeVisible()
  await expect(statusBar(page).getByText(`Menggantikan ${invoice.invoiceNo}`)).toBeVisible()
  // A Pengganti keeps the number plus Rev.n.
  await expect(
    page.getByRole("heading", { name: `Invoice ${invoice.invoiceNo} Rev.1`, exact: true }),
  ).toBeVisible()
  await expect(
    page.getByRole("heading", { name: `Invoice ${invoice.invoiceNo}`, exact: true }),
  ).toHaveCount(0)
  await expectActions(page, ["Tandai Dikirim", "Batalkan Invoice"])
})

// The void copy stays printable.
test("a cancelled invoice still downloads its PDF", async ({ page, admin, invoice }) => {
  await stubInvoicePdf(page, invoice.id)
  await setInvoiceStatus(admin, invoice.id, "cancelled", "Dibatalkan lewat API")
  await openInvoice(page, invoice)
  const download = page.waitForEvent("download")
  await page.getByRole("button", { name: "Unduh PDF" }).click()
  const file = await download
  expect(file.suggestedFilename()).toMatch(/\.pdf$/)
  expect(await file.failure()).toBeNull()
  expect((await readFile(await file.path())).subarray(0, 5).toString()).toBe("%PDF-")
})

// Dialog must open within the click.
test("the save dialog opens before the PDF is fetched", async ({ page, admin, invoice }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __save?: { bytes: string } }
    Object.defineProperty(window, "showSaveFilePicker", {
      configurable: true,
      value: async () => {
        const save = { bytes: "" }
        w.__save = save
        return {
          createWritable: async () => ({
            write: async (b: Blob) => {
              save.bytes += await b.text()
            },
            close: async () => {},
          }),
          remove: async () => {},
        }
      },
    })
  })
  const saved = () =>
    page.evaluate(() => (window as unknown as { __save?: { bytes: string } }).__save)
  let dialogFirst: boolean | undefined
  await page.route(`**/api/v1/invoices/${invoice.id}/pdf`, async (route) => {
    dialogFirst = (await saved()) !== undefined
    const response = await route.fetch()
    await route.fulfill({
      response,
      status: 200,
      contentType: "application/pdf",
      body: "%PDF-1.7\n",
    })
  })
  await setInvoiceStatus(admin, invoice.id, "cancelled", "Dibatalkan lewat API")
  await openInvoice(page, invoice)
  await page.getByRole("button", { name: "Unduh PDF" }).click()
  // The real render can be slow.
  await expect.poll(async () => (await saved())?.bytes ?? "", { timeout: 30_000 }).toContain("%PDF")
  expect(dialogFirst).toBe(true)
})

test("finance sends the invoice to a contact instead", async ({ page, client, invoice }) => {
  await openInvoice(page, invoice)
  const card = page.locator("main")
  await expect(card.getByText("Email Perusahaan", { exact: true })).toBeVisible()
  await card.getByRole("button", { name: "Ganti Penerima" }).click()
  const dialog = page.getByRole("dialog", { name: "Ganti Penerima" })
  await expect(dialog.getByRole("button", { name: /^Email Perusahaan/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  )
  await dialog.getByRole("button", { name: /^Narahubung E2E/ }).click()
  await dialog.getByRole("button", { name: "Simpan" }).click()
  await expect(dialog).toBeHidden()
  await expect(card.getByText("Email Perusahaan", { exact: true })).toHaveCount(0)
  await expect(card.getByText("Narahubung E2E", { exact: true })).toBeVisible()
  await expect(
    card.getByText(`pic.${client.name.slice(3).toLowerCase()}@example.com`),
  ).toBeVisible()
})

test("a second Coretax export asks first", async ({ page, client, invoice }) => {
  // Headless run has no save dialog.
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined })
  })
  await page.goto("/invoices")
  await page.getByPlaceholder("Cari nomor invoice atau klien...").fill(client.name)
  const xml = page.getByRole("button", { name: `Unduh Coretax XML ${invoice.invoiceNo}` })
  const first = page.waitForEvent("download")
  await xml.click()
  expect((await first).suggestedFilename()).toMatch(/\.xml$/)

  const dialog = page.getByRole("dialog", { name: "Sudah Pernah Diekspor ke Coretax" })
  await expect(async () => {
    await xml.click()
    await expect(dialog).toBeVisible({ timeout: 1000 })
  }).toPass()
  await expect(dialog).toContainText("dapat membuat faktur ganda")
  const second = page.waitForEvent("download")
  await dialog.getByRole("button", { name: "Tetap Ekspor" }).click()
  expect((await second).suggestedFilename()).toMatch(/\.xml$/)
  await expect(dialog).toBeHidden()
})

test("a date range leaves out an invoice made outside it", async ({ page, client, invoice }) => {
  await page.goto("/invoices")
  await page.getByPlaceholder("Cari nomor invoice atau klien...").fill(client.name)
  const row = page.getByRole("row").filter({ hasText: invoice.invoiceNo })
  await expect(row).toHaveCount(1)
  for (const [from, to, count] of [
    [wibDay(-9), wibDay(-2), 0],
    [wibDay(-1), wibDay(1), 1],
  ] as const) {
    await page.getByRole("button", { name: "Filter", exact: true }).click()
    const filter = page.getByRole("dialog", { name: "Filter Invoice" })
    await filter.getByLabel("Tanggal Mulai").first().fill(from)
    await filter.getByLabel("Tanggal Selesai").first().fill(to)
    await filter.getByRole("button", { name: "Terapkan" }).click()
    await expect(row).toHaveCount(count)
    if (!count)
      await expect(page.getByText(`Tidak ada hasil untuk "${client.name}".`)).toBeVisible()
  }
})

// A Coretax refusal lists its invoices.
test("a Coretax refusal names the invoice and links to it", async ({
  page,
  admin,
  client,
  invoice,
}) => {
  await moveClientNpwp(admin, client.id, "0999888777666555")
  // Headless run has no save dialog.
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined })
  })
  await page.goto("/invoices")
  await page.getByPlaceholder("Cari nomor invoice atau klien...").fill(client.name)
  const row = page.getByRole("row").filter({ hasText: invoice.invoiceNo })
  await row.getByRole("button", { name: `Unduh Coretax XML ${invoice.invoiceNo}` }).click()

  const dialog = page.getByRole("dialog", { name: "Ekspor Coretax Ditolak" })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole("heading", { name: "NPWP Klien Berubah" })).toBeVisible()
  await expect(dialog.getByRole("link", { name: invoice.invoiceNo })).toHaveAttribute(
    "href",
    `/invoices/${invoice.quotationId}`,
  )
  await dialog.getByRole("button", { name: "Mengerti" }).click()
  await expect(dialog).toBeHidden()
})

// Only Dibatalkan lists it.
test("the cancelled filter finds a cancelled invoice and opens it", async ({
  page,
  admin,
  client,
  invoice,
}) => {
  await setInvoiceStatus(admin, invoice.id, "cancelled", "Dibatalkan lewat API")
  await page.goto("/invoices")
  await page.getByPlaceholder("Cari nomor invoice atau klien...").fill(client.name)
  const row = page.getByRole("row").filter({ hasText: invoice.invoiceNo })
  await expect(page.getByText(`Tidak ada hasil untuk "${client.name}".`)).toBeVisible()
  await expect(row).toHaveCount(0)

  await page.getByRole("button", { name: "Filter", exact: true }).click()
  const filter = page.getByRole("dialog", { name: "Filter Invoice" })
  await filter.getByRole("button", { name: "Dibatalkan", exact: true }).click()
  await filter.getByRole("button", { name: "Terapkan" }).click()
  await expect(row).toHaveCount(1)
  await expect(row).toContainText("Dibatalkan")
  await expect(
    row.getByRole("button", { name: `Unduh invoice ${invoice.invoiceNo}` }),
  ).toBeVisible()
  await expect(row.getByRole("button", { name: "Unduh Coretax XML" })).toHaveCount(0)

  const link = row.getByRole("link", { name: invoice.invoiceNo })
  await expect(link).toHaveAttribute(
    "href",
    `/invoices/${invoice.quotationId}?invoiceId=${invoice.id}`,
  )
  await link.click()
  await expect(page.getByRole("heading", { name: `Invoice ${invoice.invoiceNo}` })).toBeVisible()
  await expectActions(page, ["Terbitkan Pengganti"])
})

// A browser outside Jakarta.
test.describe("in a browser west of Jakarta", () => {
  test.use({ timezoneId: "America/Los_Angeles" })

  // WIB day, as listed.
  function printed(day: string): string {
    return new Date(`${day}T12:00:00Z`).toLocaleDateString("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    })
  }

  test("invoice dates read as their WIB days", async ({ page, admin, client, invoice }) => {
    const issued = wibDay(-5)
    const due = wibDay(25)
    await setInvoiceDates(admin, invoice.id, issued, due)
    await page.goto("/invoices")
    await page.getByPlaceholder("Cari nomor invoice atau klien...").fill(client.name)
    const row = page.getByRole("row").filter({ hasText: invoice.invoiceNo })
    await expect(row).toContainText(printed(issued))
    await expect(row).toContainText(printed(due))
  })
})

// Line descriptions before the PDF.
test.describe("invoice descriptions", () => {
  const destination = "Jl. Pelabuhan Raya No. 12, Tanjung Priok, Jakarta Utara"

  async function savedDescriptions(admin: string, id: number) {
    const res = await call(`/invoices/${id}/items`, { token: admin })
    return ((await res.json()) as { description?: string }[]).map((l) => l.description)
  }

  test("a description saved before the download stays for the reprint", async ({
    page,
    admin,
    invoice,
  }) => {
    await stubInvoicePdf(page, invoice.id)
    await openInvoice(page, invoice)
    await page.getByRole("button", { name: "Unduh PDF" }).click()
    const dialog = page.getByRole("dialog", { name: "Unduh Invoice" })
    const texts = dialog.getByRole("textbox")
    await expect(texts).toHaveCount(1)
    await expect(texts.nth(0)).toHaveValue(destination)
    await expect(dialog.getByRole("button", { name: "Unduh", exact: true })).toBeVisible()

    await texts.nth(0).fill("Warna oranye, panjang 50 m")
    const download = page.waitForEvent("download")
    await dialog.getByRole("button", { name: "Simpan dan Unduh" }).click()
    expect((await download).suggestedFilename()).toMatch(/\.pdf$/)
    await expect(dialog).toBeHidden()
    expect(await savedDescriptions(admin, invoice.id)).toEqual(["Warna oranye, panjang 50 m"])

    // Reprint shows saved text, saves nothing.
    await page.getByRole("button", { name: "Unduh PDF" }).click()
    await expect(texts.nth(0)).toHaveValue("Warna oranye, panjang 50 m")
    const again = page.waitForEvent("download")
    await dialog.getByRole("button", { name: "Unduh", exact: true }).click()
    await again
    await expect(dialog).toBeHidden()

    // A cleared description prints nothing.
    await page.getByRole("button", { name: "Unduh PDF" }).click()
    await texts.nth(0).fill("")
    const cleared = page.waitForEvent("download")
    await dialog.getByRole("button", { name: "Simpan dan Unduh" }).click()
    await cleared
    await expect(dialog).toBeHidden()
    expect(await savedDescriptions(admin, invoice.id)).toEqual([""])
  })

  test("a paid invoice downloads as filed, with no dialog", async ({ page, admin, invoice }) => {
    await stubInvoicePdf(page, invoice.id)
    await setInvoiceStatus(admin, invoice.id, "sent")
    await setInvoiceStatus(admin, invoice.id, "paid")
    await openInvoice(page, invoice)
    const download = page.waitForEvent("download")
    await page.getByRole("button", { name: "Unduh PDF" }).click()
    await download
    await expect(page.getByRole("dialog", { name: "Unduh Invoice" })).toHaveCount(0)
  })

  test.describe("as finance input", () => {
    test.use({ session: "finance_input" })

    test("the PDF downloads with no dialog", async ({ page, invoice }) => {
      await stubInvoicePdf(page, invoice.id)
      await openInvoice(page, invoice)
      const download = page.waitForEvent("download")
      await page.getByRole("button", { name: "Unduh PDF" }).click()
      await download
      await expect(page.getByRole("dialog", { name: "Unduh Invoice" })).toHaveCount(0)
    })
  })
})
