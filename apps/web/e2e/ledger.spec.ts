import type { Page } from "@playwright/test"
import type { ReceivableRow } from "../src/types/generated"
import { savedTokens } from "./fixtures"
import { call, json, send } from "./support/api"
import {
  createClient,
  deactivateClient,
  deliveredInvoice,
  type SeedClient,
  type SeedInvoice,
  setInvoiceStatus,
  wibDay,
} from "./support/invoices"
import { test as base, expect } from "./support/purchasing"
import { uniqueTag } from "./support/unique-tag"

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

  test("an invoice is paid in parts with PPh, then a payment is undone", async ({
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

    // Undoing a payment reopens the invoice.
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

  test("2 people paying the same invoice record it once", async ({ page, invoice }) => {
    const link = `/receivables?q=${encodeURIComponent(invoice.invoiceNo)}`
    await page.goto(link)
    const row = page.getByRole("row").filter({ hasText: invoice.invoiceNo })
    const dialog = payDialog(page)
    await row.getByRole("button", { name: `Catat pembayaran ${invoice.invoiceNo}` }).click()
    await expect(dialog.getByLabel(/^Uang yang Diterima/)).toHaveValue("222.000")

    // A colleague pays part first.
    const token = savedTokens("superadmin").token
    const [bill] = await json<ReceivableRow[]>(call(link, { token }), "read the bill")
    await send(
      token,
      "POST",
      `/receivables/${invoice.id}/payments`,
      { entryDate: wibDay(), amount: "100000", pphAmount: "0" },
      { "If-Match": String(bill.rowVersion) },
    )
    await dialog.getByRole("button", { name: "Simpan" }).click()
    await expect(dialog.getByRole("alert")).toContainText("Sisa tagihan sudah berubah.")
    await expect(dialog).toContainText("Sisa tagihan Rp122.000.")
    await dialog.getByRole("button", { name: "Batal" }).click()

    await row.getByRole("link", { name: invoice.invoiceNo }).click()
    await card(page).getByRole("button", { name: "Catat Pembayaran" }).click()
    await expect(dialog.getByLabel(/^Uang yang Diterima/)).toHaveValue("122.000")
    await dialog.getByRole("button", { name: "Simpan" }).dblclick()
    await expect(dialog).toBeHidden()
    await expect(card(page)).toContainText("Sudah lunas.")
    await expect(card(page).getByRole("row").filter({ hasText: "Rp" })).toHaveCount(2)
  })

  test("an opening bill is typed in, refused as a duplicate, then removed", async ({
    page,
    client,
  }) => {
    const no = `INV-LAMA-${client.id}`
    await page.goto("/receivables")
    const add = page.getByRole("dialog", { name: "Catat Invoice Lama" })
    const fill = async () => {
      await page.getByRole("button", { name: "Catat Invoice Lama" }).click()
      await add.getByRole("combobox", { name: /^Klien/ }).fill(client.name)
      await page.getByRole("option", { name: client.name }).click()
      await add.getByLabel(/^No. Invoice/).fill(no)
      await add.getByLabel(/^Total Tagihan/).fill("1.500.000")
      await add.getByLabel(/^Tanggal Invoice/).fill(wibDay(-60))
      await add.getByRole("button", { name: "Simpan" }).click()
    }
    await page.getByRole("button", { name: "Catat Invoice Lama" }).click()
    await add.getByRole("button", { name: "Simpan" }).click()
    await expect(add.getByText("Pilih klien.")).toBeVisible()
    await add.getByRole("button", { name: "Batal" }).click()
    await fill()
    await expect(add).toBeHidden()
    await page.goto(`/receivables?q=${no}`)
    const row = page.getByRole("row").filter({ hasText: no })
    await expect(row).toContainText("Dicatat manual")
    await expect(row).toContainText("Rp1.500.000")
    // Blank means 30 days, so late.
    await expect(row).toContainText("Terlambat 30 hari")
    await page.getByLabel(/^Hanya yang Terlambat/).check()
    await expect(page).toHaveURL(/late=1/)
    await expect(row).toBeVisible()
    await page.getByLabel("Status Pembayaran").selectOption("partial")
    await expect(page.getByText("Tidak ada hasil untuk")).toBeVisible()
    await page.getByLabel("Status Pembayaran").selectOption("open")
    await expect(row).toContainText("Dicatat manual")
    await fill()
    await expect(add.getByText(`Invoice ini sudah ada di sistem dengan nomor ${no}.`)).toBeVisible()
    await add.getByRole("button", { name: "Batal" }).click()

    // Listed for reminders, without a page.
    await page.goto(`/invoices?q=${no}`)
    const listed = page.getByRole("row").filter({ hasText: no })
    await expect(listed).toContainText("Terlambat")
    await expect(listed.getByRole("link", { name: no })).toHaveCount(0)
    await expect(listed.getByRole("button")).toHaveCount(0)

    await page.goto(`/receivables?q=${no}`)
    await row.getByRole("button", { name: `Hapus invoice lama ${no}` }).click()
    const confirm = page.getByRole("dialog", { name: "Hapus Invoice Lama?" })
    await confirm.getByRole("button", { name: "Hapus", exact: true }).click()
    await expect(confirm).toBeHidden()
    await expect(page.getByText(`Tidak ada hasil untuk`)).toBeVisible()
  })

  test("a small difference corrects the total, a big difference is refused", async ({
    page,
    invoice,
  }) => {
    await page.goto(`/invoices/${invoice.quotationId}`)
    await page.getByRole("button", { name: "Sesuaikan Total" }).click()
    const dialog = page.getByRole("dialog", { name: "Sesuaikan Total" })
    await expect(dialog.getByLabel(/^Total yang Benar/)).toHaveValue("222.000")
    await dialog.getByLabel(/^Total yang Benar/).fill("223.000")
    await dialog.getByRole("button", { name: "Simpan" }).click()
    await expect(dialog.getByText(/harus di bawah Rp1.000. Untuk selisih/)).toBeVisible()
    await dialog.getByLabel(/^Total yang Benar/).fill("221.999,50")
    await dialog.getByRole("button", { name: "Simpan" }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText("Pembulatan", { exact: true })).toBeVisible()
    await expect(page.getByRole("heading", { level: 1 })).toContainText(invoice.invoiceNo)
    await expect(card(page)).toContainText("Rp221.999,50")
    await expect(
      page.getByText("Total disesuaikan dari Rp222.000 menjadi Rp221.999,50"),
    ).toBeVisible()
  })

  test("a purchase gets its tax invoice, a down payment, and shows in the tax recap", async ({
    page,
    seed,
    buy,
  }) => {
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 100_000 })
    const purchase = await buy.purchase({ vendor, lines: [{ item, qty: 10, price: 100_000 }] })
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date())

    await page.goto("/receivables")
    await page
      .getByRole("navigation", { name: "Tampilan Piutang dan Hutang" })
      .getByRole("link", { name: "Hutang" })
      .click()
    await page
      .getByPlaceholder("Cari nomor pembelian, nota atau vendor...")
      .fill(purchase.purchaseNo)
    const row = page.getByRole("row").filter({ hasText: purchase.purchaseNo })
    await row.getByRole("button", { name: `Faktur pajak ${purchase.purchaseNo}` }).click()
    const tax = page.getByRole("dialog", { name: "Faktur Pajak Vendor" })
    await tax.getByLabel("No. Faktur Pajak").fill(`FP-${purchase.id}`)
    await tax.getByRole("button", { name: "Simpan" }).click()
    await expect(
      tax.getByText("Isi nomor dan tanggal faktur pajak, atau kosongkan keduanya."),
    ).toBeVisible()
    await tax.getByLabel("Tanggal Faktur").fill(today)
    await tax.getByLabel("PPN", { exact: true }).fill("110.000")
    await tax.getByRole("button", { name: "Simpan" }).click()
    await expect(tax).toBeHidden()
    await expect(row).toContainText("Rp1.110.000")

    await row.getByRole("button", { name: `Catat pembayaran ${purchase.purchaseNo}` }).click()
    await payDialog(page)
      .getByLabel(/^Jumlah/)
      .fill("500.000")
    await payDialog(page).getByRole("button", { name: "Simpan" }).click()
    await expect(payDialog(page)).toBeHidden()
    await expect(row).toContainText("Dibayar Sebagian")
    await expect(row).toContainText("Rp610.000")

    await row.getByRole("link", { name: purchase.purchaseNo }).click()
    await expect(card(page)).toContainText("Sisa Rp610.000 dari Rp1.110.000.")
    // PPN never enters the cost.
    await expect(page.getByRole("row").filter({ hasText: item.name })).toContainText("Rp100.000")

    await page.goto("/tax-recap")
    const filed = page.getByRole("row").filter({ hasText: `FP-${purchase.id}` })
    await expect(filed).toContainText("Rp110.000")
    await page.addInitScript(() => {
      Object.defineProperty(window, "showSaveFilePicker", { value: undefined })
    })
    await page.reload()
    const download = page.waitForEvent("download")
    await page.getByRole("button", { name: "Ekspor Excel" }).click()
    expect((await download).suggestedFilename()).toBe("tax-recap-export.xlsx")
    // Another period leaves it out.
    await page.getByLabel("Sampai Tanggal").fill(wibDay(-40))
    await expect(page.getByRole("alert")).toHaveText(
      "Tanggal akhir tidak boleh sebelum tanggal awal.",
    )
    await page.getByLabel("Dari Tanggal").fill(wibDay(-40))
    await expect(page.getByRole("alert")).toHaveCount(0)
    await expect(filed).toHaveCount(0)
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

  test("a receivable needs a proof, payables and balances stay hidden", async ({
    page,
    invoice,
  }) => {
    await page.goto(`/receivables?q=${encodeURIComponent(invoice.invoiceNo)}`)
    await expect(page.getByRole("heading", { name: "Piutang", exact: true })).toBeVisible()
    await expect(page.getByRole("link", { name: "Hutang" })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Catat Invoice Lama" })).toBeVisible()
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
    await row.getByRole("button", { name: "Lihat Bukti" }).click()
    const proof = page.getByRole("dialog", { name: "Bukti Pembayaran" })
    await expect(proof.locator("iframe, img").first()).toBeVisible()
    await proof.getByRole("button", { name: "Tutup" }).first().click()
  })
})
