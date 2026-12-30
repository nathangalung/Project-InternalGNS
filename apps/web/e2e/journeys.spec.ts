import type { Page } from "@playwright/test"
import { savedTokens } from "./fixtures"
import {
  createClient,
  deactivateClient,
  deliveredInvoice,
  setInvoiceStatus,
  uniqueTag,
} from "./support/finance"
import { expect, test } from "./support/purchasing"
import { deactivate, type SalesSeed } from "./support/sales"

// Only the handover between two pages.

const card = (page: Page) => page.getByRole("region", { name: "Pembayaran" })

// PO of ten pieces.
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

test("a nota with a DP is still editable after its vendor and product retire", async ({
  page,
  seed,
  buy,
}) => {
  const { vendor, item, po } = await order(seed)
  const [line] = await buy.poLines(po.id)
  const nota = await buy.purchase({
    vendor,
    lines: [{ item, qty: 10, price: 10_000, poItemId: line.id }],
    receive: false,
  })
  await page.goto(`/purchases/${nota.id}`)
  await pay(page, "40.000")
  await deactivate("vendor", vendor.id)
  await deactivate("item", item.id)

  await page.goto(`/purchases/${nota.id}`)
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

test("an invoice with a DP is cancelled only after the DP leaves the kas", async ({ page }) => {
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
  const nota = await buy.purchase({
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

  await page.goto(`/purchases/${nota.id}`)
  await page.getByRole("button", { name: `Pindahkan ${first.item.name} ke stok` }).click()
  const move = page.getByRole("dialog", { name: "Pindahkan ke Stok" })
  await move.getByRole("button", { name: "Pindahkan" }).click()
  await expect(move).toBeHidden()
  await tryCancel()
  await expect(page).toHaveURL(/\/purchase-orders$/)

  await page.goto(`/purchase-orders/${second.q.id}`)
  buy.track(second.po.id)
  await page.getByRole("button", { name: `Ambil ${second.item.name} dari stok` }).click()
  const take = page.getByRole("dialog", { name: "Ambil dari Stok" })
  await take.getByLabel(/^Jumlah/).fill("10")
  await take.getByRole("button", { name: "Ambil", exact: true }).click()
  await expect(take).toBeHidden()
  // Sold 150.000, bought at 90.000.
  const profit = page.getByRole("heading", { name: "Laba PO" }).locator("xpath=..")
  await expect(profit).toHaveText(/Laba PO\s*Aktual/)
  await expect(page.getByRole("region", { name: "Laba PO" })).toContainText("Rp60.000")
})

test("a paid nota that is cancelled waits in Hutang for its refund", async ({
  page,
  seed,
  buy,
}) => {
  const vendor = await seed.vendor()
  const item = await seed.item({ vendor, cost: 10_000 })
  const nota = await buy.purchase({
    vendor,
    lines: [{ item, qty: 5, price: 10_000 }],
    receive: false,
  })
  await page.goto(`/purchases/${nota.id}`)
  await pay(page, "50.000")
  await expect(card(page)).toContainText("Sudah lunas.")
  await page.getByRole("button", { name: "Batalkan Pembelian" }).click()
  const cancel = page.getByRole("dialog", { name: /^Batalkan Pembelian PB-/ })
  await cancel.getByLabel(/^Alasan Pembatalan/).fill("Vendor tidak kirim")
  await cancel.getByRole("button", { name: "Batalkan Pembelian" }).click()
  await expect(cancel).toBeHidden()
  await expect(card(page)).toContainText("Lebih bayar Rp50.000, harus dikembalikan vendor.")

  await page.goto(`/payables?q=${encodeURIComponent(nota.purchaseNo)}`)
  const row = page.getByRole("row").filter({ hasText: nota.purchaseNo })
  await expect(row).toContainText("Lebih Bayar")
  await row.getByRole("link", { name: nota.purchaseNo }).click()
  await card(page).getByRole("button", { name: "Catat Uang Kembali" }).click()
  const refund = page.getByRole("dialog", { name: "Catat Uang Kembali" })
  await refund.getByRole("button", { name: "Simpan" }).click()
  await expect(refund).toBeHidden()
  await expect(card(page)).toContainText("Pembelian dibatalkan, tidak ada yang perlu dibayar.")
})
