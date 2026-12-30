import type { Page } from "@playwright/test"
import { savedTokens } from "./fixtures"
import {
  createClient,
  deactivateClient,
  deliveredInvoice,
  type SeedClient,
  type SeedInvoice,
  setInvoiceStatus,
  uniqueTag,
} from "./support/finance"
import { test as base, expect } from "./support/purchasing"

// Payments, kas and tax, end to end.

const test = base.extend<{ client: SeedClient; invoice: SeedInvoice }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured argument
  client: async ({}, use) => {
    const admin = savedTokens("superadmin").token
    const client = await createClient(admin, uniqueTag())
    await use(client)
    await deactivateClient(admin, client.id)
  },
  // Sent, Rp222.000 with PPN.
  invoice: async ({ client }, use) => {
    const admin = savedTokens("superadmin").token
    const invoice = await deliveredInvoice(admin, client)
    await setInvoiceStatus(admin, invoice.id, "sent")
    await use(invoice)
  },
})

const payDialog = (page: Page) => page.getByRole("dialog", { name: "Catat Pembayaran" })
const card = (page: Page) => page.getByRole("region", { name: "Pembayaran" })

test.describe("as the finance head", () => {
  test.use({ session: "finance" })

  test("an invoice is paid in two steps with PPh, then one payment is undone", async ({
    page,
    invoice,
  }) => {
    await page.goto(`/receivables?q=${encodeURIComponent(invoice.invoiceNo)}`)
    const row = page.getByRole("row").filter({ hasText: invoice.invoiceNo })
    await expect(row).toContainText("Belum Dibayar")
    await row.getByRole("button", { name: `Catat pembayaran ${invoice.invoiceNo}` }).click()
    const dialog = payDialog(page)
    // The amount starts at the rest.
    await expect(dialog.getByLabel(/^Uang yang Diterima/)).toHaveValue("222.000")
    await dialog.getByLabel(/^Uang yang Diterima/).fill("300.000")
    await dialog.getByRole("button", { name: "Simpan" }).click()
    await expect(dialog.getByText("Jumlah melebihi sisa Rp222.000.")).toBeVisible()
    await dialog.getByLabel(/^Uang yang Diterima/).fill("100.000")
    await expect(dialog.getByText("Sisa setelah ini Rp122.000.")).toBeVisible()
    await dialog.getByLabel("Keterangan").fill("DP pertama")
    await dialog.getByRole("button", { name: "Simpan" }).click()
    await expect(dialog).toBeHidden()
    await expect(row).toContainText("Dibayar Sebagian")
    await expect(row).toContainText("Rp122.000")

    await row.getByRole("link", { name: invoice.invoiceNo }).click()
    await expect(card(page)).toContainText("Sisa Rp122.000 dari Rp222.000.")
    await expect(card(page)).toContainText("DP pertama")
    await card(page).getByRole("button", { name: "Catat Pembayaran" }).click()
    await payDialog(page).getByLabel("PPh Dipotong Klien").fill("4.000")
    await expect(payDialog(page).getByLabel(/^Uang yang Diterima/)).toHaveValue("118.000")
    await payDialog(page).getByRole("button", { name: "Simpan" }).click()
    await expect(page.getByText("Pembayaran dicatat. Invoice lunas.")).toBeVisible()
    await expect(card(page)).toContainText("Sudah lunas.")
    // The slip arrives after the money.
    await expect(card(page)).toContainText("Belum ada bukti potong")
    await card(page)
      .getByRole("button", { name: /^Isi bukti potong/ })
      .click()
    const slipDialog = page.getByRole("dialog", { name: "Bukti Potong PPh" })
    await slipDialog.getByLabel("No. Bukti Potong").fill("BP-E2E")
    await slipDialog.getByRole("button", { name: "Simpan" }).click()
    await expect(slipDialog).toBeHidden()
    await expect(card(page)).toContainText("BP-E2E")
    await expect(card(page).getByRole("button", { name: "Catat Pembayaran" })).toHaveCount(0)

    await page.goto("/tax-recap")
    const slip = page.getByRole("row").filter({ hasText: "BP-E2E" })
    await expect(slip.filter({ hasText: invoice.invoiceNo })).toContainText("Rp4.000")

    // Undoing one reopens the invoice.
    await page.goto(`/cash-entries?q=${encodeURIComponent(invoice.invoiceNo)}`)
    const entry = page.getByRole("row").filter({ hasText: "Rp118.000" })
    await expect(entry).toContainText("PPh dipotong Rp4.000")
    await expect(entry.getByRole("button", { name: /^Ubah/ })).toHaveCount(0)
    await entry.getByRole("button", { name: /^Hapus/ }).click()
    const confirm = page.getByRole("dialog", { name: "Hapus Catatan Kas?" })
    await expect(confirm).toContainText(`Ini pembayaran ${invoice.invoiceNo}`)
    await confirm.getByRole("button", { name: "Hapus" }).click()
    await expect(confirm).toBeHidden()
    await page.goto(`/invoices/${invoice.quotationId}`)
    await expect(card(page)).toContainText("Sisa Rp122.000 dari Rp222.000.")
  })

  test("a nota gets its faktur, a DP, and shows in the tax recap", async ({ page, seed, buy }) => {
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 100_000 })
    const nota = await buy.purchase({ vendor, lines: [{ item, qty: 10, price: 100_000 }] })
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date())

    await page.goto("/receivables")
    await page
      .getByRole("navigation", { name: "Tampilan Piutang dan Hutang" })
      .getByRole("link", { name: "Hutang" })
      .click()
    await page.getByPlaceholder("Cari nomor pembelian, nota atau vendor...").fill(nota.purchaseNo)
    const row = page.getByRole("row").filter({ hasText: nota.purchaseNo })
    await row.getByRole("button", { name: `Faktur pajak ${nota.purchaseNo}` }).click()
    const tax = page.getByRole("dialog", { name: "Faktur Pajak Vendor" })
    await tax.getByLabel("No. Faktur Pajak").fill(`FP-${nota.id}`)
    await tax.getByRole("button", { name: "Simpan" }).click()
    await expect(
      tax.getByText("Isi nomor dan tanggal faktur pajak, atau kosongkan keduanya."),
    ).toBeVisible()
    await tax.getByLabel("Tanggal Faktur").fill(today)
    await tax.getByLabel("PPN", { exact: true }).fill("110.000")
    await tax.getByRole("button", { name: "Simpan" }).click()
    await expect(tax).toBeHidden()
    await expect(row).toContainText("Rp1.110.000")

    await row.getByRole("button", { name: `Catat pembayaran ${nota.purchaseNo}` }).click()
    await payDialog(page)
      .getByLabel(/^Jumlah/)
      .fill("500.000")
    await payDialog(page).getByRole("button", { name: "Simpan" }).click()
    await expect(payDialog(page)).toBeHidden()
    await expect(row).toContainText("Dibayar Sebagian")
    await expect(row).toContainText("Rp610.000")

    await row.getByRole("link", { name: nota.purchaseNo }).click()
    await expect(card(page)).toContainText("Sisa Rp610.000 dari Rp1.110.000.")
    // PPN never enters the cost.
    await expect(page.getByRole("row").filter({ hasText: item.name })).toContainText("Rp100.000")

    await page.goto("/tax-recap")
    await expect(page.getByRole("row").filter({ hasText: `FP-${nota.id}` })).toContainText(
      "Rp110.000",
    )
  })

  test("an account is added, used and retired", async ({ page }) => {
    const name = `Bank ${uniqueTag()}`
    await page.goto("/cash-entries")
    await page.getByRole("button", { name: "Tambah Rekening" }).click()
    const add = page.getByRole("dialog", { name: "Tambah Rekening" })
    await add.getByRole("button", { name: "Simpan" }).click()
    await expect(add.getByText("Nama rekening wajib diisi.")).toBeVisible()
    await add.getByLabel(/^Nama Rekening/).fill(name)
    await add.getByLabel("Saldo Awal", { exact: true }).fill("1.000.000")
    await add.getByRole("button", { name: "Simpan" }).click()
    await expect(add).toBeHidden()

    await page.getByRole("button", { name: "Tambah Catatan" }).click()
    const entry = page.getByRole("dialog", { name: "Tambah Catatan Kas" })
    await entry.getByRole("button", { name: "Masuk" }).click()
    await entry.getByLabel(/^Jumlah/).fill("250.000")
    await entry.getByLabel(/^Rekening/).selectOption({ label: name })
    await entry.getByLabel(/^Kategori/).fill("Bunga Bank")
    await entry.getByLabel(/^Keterangan/).fill(name)
    await entry.getByRole("button", { name: "Simpan" }).click()
    await expect(entry).toBeHidden()
    const account = page.getByRole("listitem").filter({ hasText: name })
    await expect(account).toContainText("Rp1.250.000")

    await account.getByRole("button", { name: `Ubah rekening ${name}` }).click()
    const edit = page.getByRole("dialog", { name: "Ubah Rekening" })
    await edit.getByLabel("Rekening Aktif").uncheck()
    await edit.getByRole("button", { name: "Simpan" }).click()
    await expect(edit).toBeHidden()
    await expect(account).toContainText("(Nonaktif)")
  })
})

test.describe("as finance input", () => {
  test.use({ session: "finance_input" })

  test("Piutang needs a proof, Hutang and balances stay hidden", async ({ page, invoice }) => {
    await page.goto(`/receivables?q=${encodeURIComponent(invoice.invoiceNo)}`)
    await expect(page.getByRole("heading", { name: "Piutang", exact: true })).toBeVisible()
    await expect(page.getByRole("link", { name: "Hutang" })).toHaveCount(0)
    await page.getByRole("button", { name: `Catat pembayaran ${invoice.invoiceNo}` }).click()
    await payDialog(page).getByRole("button", { name: "Simpan" }).click()
    await expect(
      payDialog(page).getByText("Lampirkan bukti pembayaran untuk mencatat pembayaran invoice."),
    ).toBeVisible()
    await payDialog(page)
      .getByLabel(/^Bukti Pembayaran/)
      .setInputFiles({
        name: "bukti.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4\n%e2e\n%%EOF\n"),
      })
    await payDialog(page).getByRole("button", { name: "Simpan" }).click()
    await expect(page.getByText("Pembayaran dicatat. Invoice lunas.")).toBeVisible()

    await page.goto(`/cash-entries?q=${encodeURIComponent(invoice.invoiceNo)}`)
    await expect(page.getByRole("region", { name: "Rekening" })).toHaveCount(0)
    const row = page.getByRole("row").filter({ hasText: invoice.invoiceNo })
    const popup = page.waitForEvent("popup")
    await row.getByRole("button", { name: "Lihat Bukti" }).click()
    await popup
  })
})
