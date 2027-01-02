import type { Page } from "@playwright/test"
import { savedTokens } from "./fixtures"
import {
  createClient,
  deactivateClient,
  deliveredInvoice,
  setInvoiceStatus,
  wibDay,
} from "./support/invoices"
import { expect, receiptFile, test } from "./support/purchasing"
import { deactivate, type SalesSeed } from "./support/sales"
import { signedInContext } from "./support/session"
import { uniqueTag } from "./support/unique-tag"

// Only the handover between 2 pages.

const card = (page: Page) => page.getByRole("region", { name: "Pembayaran" })

// PO of 10 pieces.
async function order(seed: SalesSeed, line?: { item: Awaited<ReturnType<SalesSeed["item"]>> }) {
  const client = await seed.client()
  const vendor = await seed.vendor()
  const item = line?.item ?? (await seed.item({ vendor, cost: 10_000 }))
  const q = await seed.quotation({ client, lines: [{ item, qty: 10, price: 15_000 }] })
  const po = await seed.accept(q.id)
  return { vendor, item, q, po }
}

async function pay(page: Page, amount: string) {
  await card(page).getByRole("button", { name: "Catat Pembayaran" }).click()
  const dialog = page.getByRole("dialog", { name: "Catat Pembayaran" })
  await dialog.getByLabel(/^(Jumlah|Uang yang Diterima)/).fill(amount)
  await dialog.getByRole("button", { name: "Simpan" }).click()
  await expect(dialog).toBeHidden()
}

test("a purchase with a down payment is still editable after its vendor and product retire", async ({
  page,
  seed,
  buy,
}) => {
  const { vendor, item, po } = await order(seed)
  const [line] = await buy.poLines(po.id)
  const purchase = await buy.purchase({
    vendor,
    lines: [{ item, qty: 10, price: 10_000, poItemId: line.id }],
    receive: false,
  })
  await page.goto(`/purchases/${purchase.id}`)
  await pay(page, "40.000")
  await deactivate("vendor", vendor.id)
  await deactivate("item", item.id)

  await page.goto(`/purchases/${purchase.id}`)
  await page.getByRole("link", { name: "Ubah", exact: true }).click()
  await expect(page.getByRole("combobox", { name: /^Vendor/ })).toHaveValue(vendor.name)
  await expect(page.getByRole("combobox", { name: "Produk baris 1" })).toHaveValue(item.name)
  await page.getByLabel("Harga satuan baris 1").fill("12.000")
  await page.getByRole("button", { name: "Simpan", exact: true }).click()
  await page.waitForURL(/\/purchases\/\d+$/)
  await expect(card(page)).toContainText("Sisa Rp80.000 dari Rp120.000.")
})

test("a retired product of an open PO is still bought, from another vendor", async ({
  page,
  seed,
  buy,
}) => {
  const { vendor, item, po } = await order(seed)
  const other = await seed.vendor()
  const [line] = await buy.poLines(po.id)
  await deactivate("vendor", vendor.id)
  await deactivate("item", item.id)

  await page.goto(`/purchase-needs?po=${po.id}`)
  await expect(page.getByRole("row").filter({ hasText: item.name })).toContainText("10 PCS")
  await page.goto(`/purchases/add?needs=${line.id}`)
  await expect(page.getByRole("combobox", { name: "Produk baris 1" })).toHaveValue(item.name)
  await page.getByRole("combobox", { name: /^Vendor/ }).fill(other.name)
  await page.getByRole("option", { name: new RegExp(other.name) }).click()
  await page.getByLabel("Harga satuan baris 1").fill("9.000")
  await page.getByRole("button", { name: "Simpan sebagai Dipesan" }).click()
  await page.waitForURL(/\/purchases\/\d+$/)
  buy.adopt(Number(new URL(page.url()).pathname.split("/").pop()), po.id)
  await expect(page.getByText("Dipesan", { exact: true }).first()).toBeVisible()
})

test("an invoice with a down payment is cancelled only after the payment leaves the cash ledger", async ({
  page,
}) => {
  const admin = savedTokens("superadmin").token
  const client = await createClient(admin, uniqueTag())
  const invoice = await deliveredInvoice(admin, client)
  await setInvoiceStatus(admin, invoice.id, "sent")

  await page.goto(`/invoices/${invoice.quotationId}`)
  await pay(page, "50.000")
  const bar = page.getByRole("region", { name: "Status Invoice" })
  const cancel = page.getByRole("dialog", { name: "Batalkan Invoice" })
  await bar.getByRole("button", { name: "Batalkan Invoice" }).click()
  await cancel.getByLabel(/^Alasan/).fill("Salah tagih")
  await cancel.getByRole("button", { name: "Batalkan Invoice", exact: true }).click()
  await expect(page.getByText(/Invoice ini sudah menerima pembayaran/)).toBeVisible()

  await page.goto(`/cash-entries?q=${encodeURIComponent(invoice.invoiceNo)}`)
  await page
    .getByRole("row")
    .filter({ hasText: "Rp50.000" })
    .getByRole("button", { name: /^Hapus/ })
    .click()
  const confirm = page.getByRole("dialog", { name: "Hapus Catatan Kas?" })
  await confirm.getByRole("button", { name: "Hapus" }).click()
  await expect(confirm).toBeHidden()

  await page.goto(`/invoices/${invoice.quotationId}`)
  await bar.getByRole("button", { name: "Batalkan Invoice" }).click()
  await cancel.getByLabel(/^Alasan/).fill("Salah tagih")
  await cancel.getByRole("button", { name: "Batalkan Invoice", exact: true }).click()
  await expect(bar.getByText("Dibatalkan", { exact: true })).toBeVisible()
  await deactivateClient(admin, client.id)
})

test("goods of a cancelled PO move to stock and serve another PO", async ({ page, seed, buy }) => {
  const first = await order(seed)
  const second = await order(seed, { item: first.item })
  const [line] = await buy.poLines(first.po.id)
  const purchase = await buy.purchase({
    vendor: first.vendor,
    lines: [{ item: first.item, qty: 10, price: 9_000, poItemId: line.id }],
  })
  const tryCancel = async () => {
    await page.goto(`/purchase-orders/${first.q.id}`)
    await page.getByRole("button", { name: "Pending", exact: true }).click()
    await page.getByRole("menuitemradio", { name: "Dibatalkan", exact: true }).click()
    await page.getByRole("button", { name: "Simpan Data" }).click()
    const modal = page.getByRole("dialog", { name: "Ubah Status Menjadi Dibatalkan" })
    await modal.getByLabel(/Alasan/).fill("Klien batal pesan")
    await modal.getByRole("button", { name: "Simpan", exact: true }).click()
  }
  await tryCancel()
  await expect(page.getByText(/PO ini sudah punya pembelian/).first()).toBeVisible()

  await page.goto(`/purchases/${purchase.id}`)
  await page.getByRole("button", { name: `Pindahkan ${first.item.name} ke stok` }).click()
  const move = page.getByRole("dialog", { name: "Pindahkan ke Stok" })
  await move.getByRole("button", { name: "Pindahkan" }).click()
  await expect(move).toBeHidden()
  await tryCancel()
  await expect(page).toHaveURL(/\/purchase-orders$/)

  await page.goto(`/purchases/po/${second.po.id}`)
  buy.track(second.po.id)
  await page.getByRole("button", { name: `Ambil ${second.item.name} dari stok` }).click()
  const take = page.getByRole("dialog", { name: "Ambil dari Stok" })
  await take.getByLabel(/^Jumlah/).fill("10")
  await take.getByRole("button", { name: "Ambil", exact: true }).click()
  await expect(take).toBeHidden()
  await page.goto(`/purchase-orders/${second.q.id}`)
  // Sold 150.000, bought at 90.000.
  const profit = page.getByRole("region", { name: "Laba PO" })
  await expect(profit.getByRole("columnheader", { name: "Aktual" })).toBeVisible()
  await expect(profit).toContainText("Rp60.000")
})

test("a paid purchase that is cancelled waits in payables for its refund", async ({
  page,
  seed,
  buy,
}) => {
  const vendor = await seed.vendor()
  const item = await seed.item({ vendor, cost: 10_000 })
  const purchase = await buy.purchase({
    vendor,
    lines: [{ item, qty: 5, price: 10_000 }],
    receive: false,
  })
  await page.goto(`/purchases/${purchase.id}`)
  await pay(page, "50.000")
  await expect(card(page)).toContainText("Sudah lunas.")
  await page.getByRole("button", { name: "Batalkan Pembelian" }).click()
  const cancel = page.getByRole("dialog", { name: /^Batalkan Pembelian PB-/ })
  await cancel.getByLabel(/^Alasan Pembatalan/).fill("Vendor tidak kirim")
  await cancel.getByRole("button", { name: "Batalkan Pembelian" }).click()
  await expect(cancel).toBeHidden()
  await expect(card(page)).toContainText("Lebih bayar Rp50.000, harus dikembalikan vendor.")

  await page.goto(`/payables?q=${encodeURIComponent(purchase.purchaseNo)}`)
  const row = page.getByRole("row").filter({ hasText: purchase.purchaseNo })
  await expect(row).toContainText("Lebih Bayar")
  await row.getByRole("link", { name: purchase.purchaseNo }).click()
  await card(page).getByRole("button", { name: "Catat Uang Kembali" }).click()
  const refund = page.getByRole("dialog", { name: "Catat Uang Kembali" })
  await refund.getByRole("button", { name: "Simpan" }).click()
  await expect(refund).toBeHidden()
  await expect(card(page)).toContainText("Pembelian dibatalkan, tidak ada yang perlu dibayar.")
})

test("a delivered PO is cancelled, goods go back and the client is refunded", async ({
  page,
  seed,
  buy,
}) => {
  const { vendor, item, q, po } = await order(seed)
  const [line] = await buy.poLines(po.id)
  const purchase = await buy.purchase({
    vendor,
    lines: [{ item, qty: 10, price: 9_000, poItemId: line.id }],
  })
  const inv = await seed.deliver(po)
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined })
  })
  await setInvoiceStatus(savedTokens("superadmin").token, inv.id, "sent")
  await page.goto(`/invoices/${q.id}`)
  await pay(page, "50.000")

  await page.goto(`/purchase-orders/${q.id}`)
  await page.getByRole("button", { name: "Batalkan PO", exact: true }).click()
  const modal = page.getByRole("dialog", { name: /^Batalkan PO/ })
  await expect(modal).toContainText(`Invoice ${inv.invoiceNo} ikut dibatalkan.`)
  await modal.getByRole("button", { name: "Batalkan PO" }).click()
  await expect(modal.getByText("Alasan pembatalan wajib diisi.")).toBeVisible()
  await expect(modal.getByText("Unggah berita acara pembatalan PO.")).toBeVisible()
  await modal.getByLabel(/^Alasan/).fill("Klien batal pesan")
  await modal.getByLabel(/^Berita Acara/).setInputFiles(receiptFile)
  await modal.getByLabel("Catatan Uang Kembali").fill("DP dikembalikan penuh")
  await modal.getByLabel("Retur ke Vendor").check()
  const back = modal.getByLabel("Uang Kembali dari Vendor")
  await expect(back).toHaveValue("90.000")
  await back.fill("95.000")
  await modal.getByRole("button", { name: "Batalkan PO" }).click()
  await expect(modal.getByText("Uang kembali melebihi nilai notanya.")).toBeVisible()
  await back.fill("80.000")
  await modal.getByRole("button", { name: "Batalkan PO" }).click()
  await expect(modal).toBeHidden()
  const kept = page.getByRole("region", { name: "Pembatalan PO" })
  await expect(kept).toContainText("DP dikembalikan penuh")
  const download = page.waitForEvent("download")
  await kept.getByRole("button", { name: "Unduh Berita Acara" }).click()
  expect((await download).suggestedFilename()).toBe("cancellation-report.pdf")

  // The nota owes less, stock stays empty.
  await page.goto(`/purchases/${purchase.id}`)
  await expect(page.getByRole("region", { name: "Total" })).toContainText("Diretur ke Vendor")
  await expect(card(page)).toContainText("Sisa Rp10.000 dari Rp10.000.")

  // The client's DP waits in Piutang.
  await page.goto(`/receivables?q=${encodeURIComponent(inv.invoiceNo)}&state=over`)
  const row = page.getByRole("row").filter({ hasText: inv.invoiceNo })
  await expect(row).toContainText("Lebih Bayar")
  await row.getByRole("link", { name: inv.invoiceNo }).click()
  await expect(card(page)).toContainText("Lebih bayar Rp50.000, harus dikembalikan ke klien.")
  await card(page).getByRole("button", { name: "Catat Uang Kembali" }).click()
  const refund = page.getByRole("dialog", { name: "Catat Uang Kembali" })
  await expect(refund.getByLabel(/^Dibayar dari Rekening/)).toBeVisible()
  await refund.getByRole("button", { name: "Simpan" }).click()
  await expect(refund).toBeHidden()
  await expect(card(page)).toContainText("Invoice dibatalkan, tidak ada yang perlu dibayar klien.")

  // A refund holds its DP.
  await page.goto(`/cash-entries?q=${encodeURIComponent(inv.invoiceNo)}`)
  const confirm = page.getByRole("dialog", { name: "Hapus Catatan Kas?" })
  const remove = async (category: string, note: string) => {
    await page
      .getByRole("row")
      .filter({ hasText: category })
      .getByRole("button", { name: /^Hapus/ })
      .click()
    await expect(confirm).toContainText(`${note} ${inv.invoiceNo}`)
    await confirm.getByRole("button", { name: "Hapus" }).click()
  }
  await remove("Pembayaran Invoice", "Ini pembayaran")
  await expect(page.getByText(/Hapus catatan uang kembalinya dulu/)).toBeVisible()
  await confirm.getByRole("button", { name: "Batal" }).click()
  await remove("Pengembalian ke Klien", "Ini uang kembali untuk")
  await expect(confirm).toBeHidden()
  await remove("Pembayaran Invoice", "Ini pembayaran")
  await expect(page.getByText("Tidak ada hasil untuk")).toBeVisible()
})

test("goods sent back lower the PPN Masukan only once their nota retur is filed", async ({
  page,
  seed,
  buy,
}) => {
  const { vendor, item, q, po } = await order(seed)
  const [line] = await buy.poLines(po.id)
  const purchase = await buy.purchase({
    vendor,
    lines: [{ item, qty: 10, price: 9_000, poItemId: line.id }],
  })
  await seed.deliver(po)
  const payables = `/payables?state=all&q=${encodeURIComponent(purchase.purchaseNo)}`
  const bill = page.getByRole("row").filter({ hasText: purchase.purchaseNo })
  await page.goto(payables)
  await expect(bill.getByRole("button", { name: /^Nota retur/ })).toHaveCount(0)
  await bill.getByRole("button", { name: /^Faktur pajak/ }).click()
  const faktur = page.getByRole("dialog", { name: "Faktur Pajak Vendor" })
  await faktur.getByLabel(/^PPN/).fill("9.900")
  await faktur.getByLabel(/^No. Faktur Pajak/).fill(`F-${purchase.id}`)
  await faktur.getByLabel(/^Tanggal Faktur/).fill(wibDay())
  await faktur.getByRole("button", { name: "Simpan" }).click()
  await expect(faktur).toBeHidden()

  await page.goto(`/purchase-orders/${q.id}`)
  await page.getByRole("button", { name: "Batalkan PO", exact: true }).click()
  const modal = page.getByRole("dialog", { name: /^Batalkan PO/ })
  await modal.getByLabel(/^Alasan/).fill("Klien batal pesan")
  await modal.getByLabel(/^Berita Acara/).setInputFiles(receiptFile)
  await modal.getByLabel("Retur ke Vendor").check()
  await expect(modal.getByLabel("Uang Kembali dari Vendor")).toHaveValue("99.900")
  await modal.getByRole("button", { name: "Batalkan PO" }).click()
  await expect(modal).toBeHidden()

  const recap = page.getByRole("row").filter({ hasText: purchase.purchaseNo })
  const waiting = page.getByText(/retur ke vendor yang belum ada nota returnya/)
  await page.goto("/tax-recap")
  await expect(waiting).toBeVisible()
  await expect(recap).toHaveCount(1)

  await page.goto(payables)
  await bill.getByRole("button", { name: /^Nota retur/ }).click()
  const note = page.getByRole("dialog", { name: "Nota Retur" })
  await expect(note.getByLabel(/^PPN/)).toHaveValue("9.900")
  await note.getByLabel("No. Nota Retur").fill(`NR-${purchase.id}`)
  await note.getByRole("button", { name: "Simpan" }).click()
  await expect(note.getByLabel("No. Nota Retur")).toBeFocused()
  await note.getByLabel("Tanggal Nota Retur").fill(wibDay())
  await note.getByLabel(/^PPN/).fill("9.901")
  await note.getByRole("button", { name: "Simpan" }).click()
  await expect(note.getByLabel(/^PPN/)).toHaveAttribute("aria-invalid", "true")
  await note.getByLabel(/^PPN/).fill("9.900")
  await note.getByRole("button", { name: "Simpan" }).click()
  await expect(note).toBeHidden()

  await page.goto("/tax-recap")
  const back = recap.filter({ hasText: `NR-${purchase.id}` })
  await expect(back).toContainText("Retur PPN Masukan")
  await expect(back).toContainText("-Rp90.000")
  await expect(back).toContainText("-Rp9.900")
  await expect(recap).toHaveCount(2)
})

test("finance input meets a payment the head recorded, then a PO the owner called off", async ({
  page,
  browser,
  seed,
}) => {
  const { q, po } = await order(seed)
  const inv = await seed.deliver(po)
  await setInvoiceStatus(savedTokens("superadmin").token, inv.id, "sent")
  const { email = "", password = "" } = savedTokens("finance_input")
  const clerk = await signedInContext(browser, { email, password })
  try {
    // The dialog opens before the head pays.
    await clerk.page.goto(`/receivables?q=${encodeURIComponent(inv.invoiceNo)}`)
    await clerk.page.getByRole("button", { name: `Catat pembayaran ${inv.invoiceNo}` }).click()
    const dialog = clerk.page.getByRole("dialog", { name: "Catat Pembayaran" })
    await dialog.getByLabel(/^Bukti Pembayaran/).setInputFiles(receiptFile)
    await page.goto(`/invoices/${q.id}`)
    await pay(page, "50.000")

    const save = dialog.getByRole("button", { name: "Simpan" })
    const stale = dialog.getByText(/^Sisa tagihan sudah berubah\./)
    await save.click()
    await expect(stale).toBeVisible()
    // The typed amount no longer fits.
    await save.click()
    await expect(dialog.getByText("Jumlah melebihi sisa Rp116.500.")).toBeVisible()
    await dialog.getByRole("button", { name: "Batal" }).click()
    await clerk.page.getByRole("button", { name: `Catat pembayaran ${inv.invoiceNo}` }).click()
    await expect(dialog).toContainText("Sisa tagihan Rp116.500.")

    await page.goto(`/purchase-orders/${q.id}`)
    await page.getByRole("button", { name: "Batalkan PO", exact: true }).click()
    const modal = page.getByRole("dialog", { name: /^Batalkan PO/ })
    await modal.getByLabel(/^Alasan/).fill("Klien batal pesan")
    await modal.getByLabel(/^Berita Acara/).setInputFiles(receiptFile)
    await modal.getByRole("button", { name: "Batalkan PO" }).click()
    await expect(modal).toBeHidden()

    await dialog.getByLabel(/^Bukti Pembayaran/).setInputFiles(receiptFile)
    const late = clerk.page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith("/payments"),
    )
    await save.click()
    expect((await late).ok()).toBe(false)
    await clerk.page.goto(`/invoices/${q.id}`)
    await expect(card(clerk.page)).toContainText(
      "Lebih bayar Rp50.000, harus dikembalikan ke klien.",
    )
    // Giving money back is the head's.
    await expect(card(clerk.page).getByRole("button", { name: /^Catat/ })).toHaveCount(0)
  } finally {
    await clerk.context.close()
  }
})
