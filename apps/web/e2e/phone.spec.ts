import type { Locator, Page } from "@playwright/test"
import { setInvoiceStatus } from "./support/invoices"
import { expect, test } from "./support/purchasing"
import { adminToken, api } from "./support/sales"

// Smallest phone, the pages people open.

test.use({ viewport: { width: 320, height: 640 } })

// Pages without a record, and their dialogs.
const lists: readonly { path: string; dialogs: readonly string[] }[] = [
  { path: "/", dialogs: [] },
  { path: "/quotations", dialogs: ["Filter"] },
  { path: "/quotations/add", dialogs: [] },
  { path: "/purchase-orders", dialogs: ["Filter"] },
  { path: "/invoices", dialogs: ["Filter"] },
  {
    path: "/cash-entries",
    dialogs: ["Filter", "Tambah Catatan", "Catatan Terhapus", "Tambah Rekening"],
  },
  { path: "/receivables", dialogs: ["Catat Invoice Lama"] },
  { path: "/payables", dialogs: [] },
  { path: "/tax-recap", dialogs: [] },
  { path: "/purchases", dialogs: [] },
  { path: "/purchases/receipts", dialogs: ["Filter"] },
  { path: "/purchases/add", dialogs: [] },
  { path: "/purchase-needs", dialogs: [] },
  { path: "/stock", dialogs: ["Stok Awal"] },
  { path: "/profit-report", dialogs: ["Filter"] },
  { path: "/clients", dialogs: ["Filter", "Tambah Klien"] },
  { path: "/vendors", dialogs: ["Filter", "Tambah Vendor"] },
  { path: "/products", dialogs: ["Filter", "Tambah Produk"] },
  { path: "/users", dialogs: ["Filter", "Tambah Pengguna"] },
]

// Controls a screen reader cannot name.
function unnamed(scope: Locator): Promise<string[]> {
  return scope.evaluate((root) => {
    const text = (ids: string | null) =>
      (ids ?? "")
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join("")
    const controls = "input:not([type=hidden]), select, textarea, button, a[href]"
    return [...root.querySelectorAll<HTMLInputElement>(controls)]
      .filter((el) => el.checkVisibility())
      .filter((el) => {
        const label = [...(el.labels ?? [])].map((l) => l.textContent).join("")
        const own = el.matches("button, a") ? el.textContent : ""
        const alt = el.querySelector("img")?.alt ?? ""
        return !`${text(el.getAttribute("aria-labelledby"))}${el.ariaLabel ?? ""}${label}${own}${alt}${el.title}`.trim()
      })
      .map((el) => el.outerHTML.slice(0, 160))
  })
}

async function expectFits(page: Page, path: string): Promise<void> {
  await expect(page.locator("main h1")).toBeVisible()
  const main = page.locator("main")
  await expect(main.getByText(/^Memuat/)).toHaveCount(0)
  const over = await main.evaluate((m) => [
    m.scrollWidth - m.clientWidth,
    document.documentElement.scrollWidth - innerWidth,
  ])
  expect.soft(over, `${path} scrolls sideways`).toEqual([0, 0])
  expect.soft(await unnamed(main), `${path} controls without a name`).toEqual([])
}

// Opens, fits, closes, hands focus back.
async function expectDialogFits(page: Page, path: string, name: string | RegExp): Promise<void> {
  const where = `${path} ${name}`
  const opener = page.getByRole("main").getByRole("button", { name, exact: true }).first()
  await opener.click()
  const dialog = page.getByRole("dialog")
  await expect(dialog, where).toBeVisible()
  await expect(dialog.getByText(/^Memuat/)).toHaveCount(0)
  const body = dialog.locator('[data-slot="dialog-body"]')
  const over = await body.evaluate((b) => b.scrollWidth - b.clientWidth)
  expect.soft(over, `${where} scrolls sideways`).toBe(0)
  const box = await dialog.boundingBox()
  expect.soft(box?.x, `${where} left edge`).toBeGreaterThanOrEqual(0)
  expect.soft((box?.x ?? 0) + (box?.width ?? 0), `${where} right edge`).toBeLessThanOrEqual(320)
  expect.soft((box?.y ?? 0) + (box?.height ?? 0), `${where} bottom edge`).toBeLessThanOrEqual(640)
  expect.soft(await unnamed(dialog), `${where} controls without a name`).toEqual([])
  await page.keyboard.press("Escape")
  await expect(dialog, where).toBeHidden()
  await expect.soft(opener, where).toBeFocused()
}

for (const { path, dialogs } of lists) {
  test(`${path} and its dialogs fit the screen`, async ({ page }) => {
    await page.goto(path)
    await expectFits(page, path)
    for (const name of dialogs) await expectDialogFits(page, path, name)
  })
}

test("documents, records and their dialogs fit the screen", async ({ page, seed, buy }) => {
  test.setTimeout(180_000)
  const client = await seed.client({ label: "PT Pelayaran Samudra Perkasa Nusantara Abadi" })
  const vendor = await seed.vendor({ label: "CV Sumber Peralatan Kapal Sejahtera Bersama" })
  const item = await seed.item({
    vendor,
    cost: 150_000,
    label: "Tali Tambat Polypropylene 12 Strand Diameter 40 MM",
  })
  const lines = [{ item, qty: 10, price: 250_000 }]
  const draft = await seed.quotation({ client, lines, shippingCost: 50_000 })
  const open = await seed.quotation({ client, lines })
  const po = await seed.accept(open.id)
  const [line] = await buy.poLines(po.id)
  const nota = await buy.purchase({
    vendor,
    lines: [{ item, qty: 10, price: 150_000, poItemId: line.id }],
    receive: false,
  })
  const billed = await seed.quotation({ client, lines })
  const delivered = await seed.accept(billed.id)
  const invoice = await seed.deliver(delivered)
  await setInvoiceStatus(adminToken(), invoice.id, "sent")
  await buy.opening(item, 5, 150_000)
  const me = await api<{ id: number; name: string }>("GET", "/auth/me")

  const pages: readonly { path: string; title: string; dialogs: readonly (string | RegExp)[] }[] = [
    { path: `/quotations/${draft.id}`, title: draft.quotationNo, dialogs: [] },
    { path: `/quotations/${draft.id}/edit`, title: draft.quotationNo, dialogs: ["Ganti Klien"] },
    {
      path: `/quotations/${draft.id}/edit?step=2`,
      title: draft.quotationNo,
      dialogs: ["Tambah Produk"],
    },
    { path: `/quotations/${open.id}`, title: open.quotationNo, dialogs: ["Ganti Narahubung"] },
    {
      path: `/purchase-orders/${open.id}`,
      title: po.poNumber ?? "",
      dialogs: ["Unggah Berkas", "Ganti Klien"],
    },
    {
      path: `/purchase-orders/${open.id}/edit?step=1`,
      title: po.poNumber ?? "",
      dialogs: ["Tambah Produk", /Diskon/],
    },
    {
      path: `/purchase-orders/${billed.id}`,
      title: delivered.poNumber ?? "",
      dialogs: ["Batalkan PO", "Unduh Surat Jalan", "Lihat Berkas"],
    },
    {
      path: `/invoices/${billed.id}`,
      title: invoice.invoiceNo,
      dialogs: ["Ganti Penerima", "Unduh PDF", "Sesuaikan Total", "Batalkan Invoice"],
    },
    {
      path: `/purchases/${nota.id}`,
      title: nota.purchaseNo,
      dialogs: [/^Batalkan/, `Pindahkan ${item.name} ke stok`],
    },
    { path: `/purchases/${nota.id}/edit`, title: nota.purchaseNo, dialogs: [] },
    { path: `/purchases/po/${po.id}`, title: po.poNumber ?? "", dialogs: [] },
    { path: `/stock/${item.id}/${nota.lines?.[0].unitId}`, title: item.name, dialogs: [] },
    { path: `/users/${me.id}`, title: me.name, dialogs: [] },
    { path: `/clients/${client.id}`, title: client.name, dialogs: ["Hapus Permanen"] },
    { path: `/vendors/${vendor.id}`, title: vendor.name, dialogs: ["Hapus Permanen"] },
    {
      path: `/products/${item.id}`,
      title: item.name,
      dialogs: ["Tambah Vendor", `Ubah vendor ${vendor.name}`],
    },
  ]
  for (const { path, title, dialogs } of pages) {
    await test.step(path, async () => {
      await page.goto(path)
      await expectFits(page, path)
      expect.soft(await page.title(), `${path} tab title`).toContain(title)
      for (const name of dialogs) await expectDialogFits(page, path, name)
    })
  }
})
