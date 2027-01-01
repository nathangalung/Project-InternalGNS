import type { Page } from "@playwright/test"
import type { InvoiceDetail, PurchaseOrderItemRow } from "../src/types/generated"
import { expect, test } from "./support/purchasing"
import {
  api,
  clearVendorStoreUrl,
  idFrom,
  pdfFile,
  rupiah,
  type SalesSeed,
  type SeedClient,
  tinyPng,
} from "./support/sales"

// PO flows through the UI.

// A draft first keeps the ids apart.
async function acceptedPo(
  seed: SalesSeed,
  opts: { client?: SeedClient; discountPct?: number; poNumber?: string | null } = {},
) {
  const client = opts.client ?? (await seed.client())
  const vendor = await seed.vendor()
  const item = await seed.item({ vendor, cost: 60_000 })
  const lines = [{ item, qty: 3, price: 100_000, cost: 60_000 }]
  await seed.quotation({ client, lines })
  const q = await seed.quotation({ client, lines, discountPct: opts.discountPct })
  const po = await seed.accept(q.id, { poNumber: opts.poNumber })
  expect(po.id).not.toBe(q.id)
  return { client, vendor, item, q, po }
}

// Pick and save a move.
async function choosePoStatus(page: Page, current: string, next: string): Promise<void> {
  await page.getByRole("button", { name: current, exact: true }).click()
  await page.getByRole("menuitemradio", { name: next, exact: true }).click()
  await page.getByRole("button", { name: "Simpan Data" }).click()
  if (next !== "Dikirim") return
  // Delivery bills the client, so it asks.
  const confirm = page.getByRole("dialog", { name: "Ubah Status Menjadi Dikirim" })
  await confirm.getByRole("button", { name: "Simpan", exact: true }).click()
}

test.describe("purchase order detail", () => {
  test("links, client card and totals come from the PO", async ({ page, seed }) => {
    // A client number with slashes shows whole.
    const { client, q, po } = await acceptedPo(seed, {
      discountPct: 10,
      poNumber: `${seed.prefix}/PO/KLIEN/07`,
    })

    await page.goto("/purchase-orders")
    await page.getByPlaceholder("Cari nomor PO atau klien...").fill(seed.prefix)
    const row = page.getByRole("row", { name: new RegExp(client.name) })
    await expect(row).toHaveCount(1)
    // PO routes are keyed by quotation id.
    const poLink = row.getByRole("link", { name: po.poNumber ?? "", exact: true })
    await expect(poLink).toHaveAttribute("href", `/purchase-orders/${q.id}`)
    await expect(row.getByRole("link", { name: client.name })).toHaveAttribute(
      "href",
      `/clients/${client.id}`,
    )
    await poLink.click()

    await expect(page.getByRole("heading", { name: `Purchase Order ${po.poNumber}` })).toBeVisible()
    await expect(page.getByRole("link", { name: q.quotationNo })).toHaveAttribute(
      "href",
      `/quotations/${q.id}`,
    )

    const card = page.getByRole("heading", { name: "Ringkasan Klien" }).locator("xpath=..")
    await expect(card.getByRole("link", { name: client.name })).toHaveAttribute(
      "href",
      `/clients/${client.id}`,
    )
    // Card shows the client's own data.
    await expect(card).toContainText("0123456789012345")
    await expect(card).toContainText("Jl. Pelabuhan Raya No. 12, Tanjung Priok, Jakarta Utara")
    await expect(card).toContainText(client.contactEmail ?? "")
    await expect(card).toContainText("+62 81234567890")

    // Breakdown is the discounted PO.
    const breakdown = page.getByRole("heading", { name: "Rincian Biaya" }).locator("xpath=..")
    await expect(breakdown).toContainText("Diskon Produk 10%")
    await expect(
      breakdown.getByText("Grand Total", { exact: true }).locator("xpath=following-sibling::*[1]"),
    ).toHaveText(rupiah(Number(po.poGrandTotal)))
  })

  test("the PO editor edits the same PO and saving keeps its discount and notes", async ({
    page,
    seed,
  }) => {
    const { q, po: accepted } = await acceptedPo(seed, { discountPct: 5 })
    const po = await seed.setPoNotes(accepted, "Kirim lewat pelabuhan Tanjung Priok")
    expect(po.poGrandTotal).toBe(accepted.poGrandTotal)

    await page.goto(`/purchase-orders/${q.id}`)
    await page.getByRole("button", { name: "Ubah", exact: true }).click()
    // Edit route uses quotation id.
    await expect(page).toHaveURL(new RegExp(`/purchase-orders/${q.id}/edit$`))
    await expect(page.getByRole("heading", { name: "Ubah Purchase Order" })).toBeVisible()
    // Wizard opens with the PO discount.
    await expect(page.getByRole("button", { name: "Diskon (5%)" })).toBeVisible()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    // PO keeps its quotation's terms.
    await expect(page.getByRole("heading", { name: "Ringkasan Klien" })).toBeVisible()
    await expect(page.getByLabel("Masa Berlaku (Hari)")).toHaveCount(0)
    await expect(page.locator("main")).not.toContainText("wajib diisi sebelum menyimpan")
    await page.getByRole("button", { name: "Simpan", exact: true }).click()

    await expect(page).toHaveURL(new RegExp(`/purchase-orders/${q.id}$`))
    await expect(page.getByRole("heading", { name: `Purchase Order ${po.poNumber}` })).toBeVisible()
    await expect
      .poll(async () => {
        const saved = await seed.poByQuotation(q.id)
        return [saved.rowVersion > po.rowVersion, saved.discountPct, saved.notes]
      })
      .toEqual([true, "5.00", "Kirim lewat pelabuhan Tanjung Priok"])
    expect((await seed.poByQuotation(q.id)).poGrandTotal).toBe(po.poGrandTotal)
  })

  test("a price changed in the PO editor reprices the PO", async ({ page, seed }) => {
    const { q, po } = await acceptedPo(seed)
    expect(po.poProductTotal).toBe("300000.00")

    await page.goto(`/purchase-orders/${q.id}/edit`)
    await page.getByRole("button", { name: "Ubah produk 1" }).click()
    const modal = page.getByRole("dialog", { name: "Ubah Produk PO" })
    await expect(modal.getByLabel("Harga Jual Satuan *")).toHaveValue("100.000")
    await modal.getByLabel("Harga Jual Satuan *").fill("120000")
    await modal.getByRole("button", { name: "Simpan Perubahan" }).click()
    const confirm = page.getByRole("dialog", { name: "Konfirmasi Perubahan Harga" })
    await expect(confirm).toContainText("Rp100.000 menjadi Rp120.000")
    await confirm.getByRole("button", { name: "Ya, Ubah" }).click()
    await expect(modal).toBeHidden()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Simpan", exact: true }).click()

    await expect(page).toHaveURL(new RegExp(`/purchase-orders/${q.id}$`))
    await expect.poll(async () => (await seed.poByQuotation(q.id)).poProductTotal).toBe("360000.00")
    const saved = await seed.poByQuotation(q.id)
    const breakdown = page.getByRole("heading", { name: "Rincian Biaya" }).locator("xpath=..")
    await expect(
      breakdown.getByText("Grand Total", { exact: true }).locator("xpath=following-sibling::*[1]"),
    ).toHaveText(rupiah(Number(saved.poGrandTotal)))
  })

  test("a vendor changed in the PO editor is saved on the line", async ({ page, seed }) => {
    const { vendor, item, q, po } = await acceptedPo(seed)
    const other = await seed.vendor({ label: "Vendor Pengganti" })
    await seed.linkVendor(item, other, 50_000)

    await page.goto(`/purchase-orders/${q.id}/edit`)
    await expect(page.locator("main")).toContainText(vendor.name)
    await page.getByRole("button", { name: "Ubah produk 1" }).click()
    const modal = page.getByRole("dialog", { name: "Ubah Produk PO" })
    await modal.getByLabel("Nama Vendor *").click()
    await modal.getByLabel("Nama Vendor *").fill(other.name)
    await page.getByRole("option", { name: new RegExp(other.name) }).click()
    // Pick brings the vendor's harga beli.
    await expect(modal.getByLabel("Harga Beli Satuan *")).toHaveValue("50.000")
    await modal.getByRole("button", { name: "Simpan Perubahan" }).click()
    await expect(modal).toBeHidden()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Simpan", exact: true }).click()

    await expect(page).toHaveURL(new RegExp(`/purchase-orders/${q.id}$`))
    await expect
      .poll(async () => {
        const items = await api<PurchaseOrderItemRow[]>("GET", `/purchase-orders/${po.id}/items`)
        const line = items.find((it) => it.itemType === "product")
        return [line?.vendorId, line?.costPrice]
      })
      .toEqual([other.id, "50000.00"])
    // Editor reopens on the saved vendor.
    await page.goto(`/purchase-orders/${q.id}/edit`)
    await expect(page.locator("main")).toContainText(other.name)
    await expect(page.locator("main")).not.toContainText(vendor.name)
  })

  test("the PO editor rewrites the request apart from the offer it bills", async ({
    page,
    seed,
  }) => {
    const { q, po, item } = await acceptedPo(seed)
    const request = `${seed.prefix} kawat las 2,6mm sesuai PO klien`
    const offer = `${seed.prefix} KAWAT LAS STAINLESS 2.6MM NSN 308L`

    await page.goto(`/purchase-orders/${q.id}/edit`)
    await page.getByRole("button", { name: "Ubah produk 1" }).click()
    const modal = page.getByRole("dialog", { name: "Ubah Produk PO" })
    // The quotation's request, raw.
    await expect(modal.getByLabel("Nama Produk Request *")).toHaveValue(item.name)
    await modal.getByLabel("Nama Produk Request *").fill(request)
    // No catalog list under the request.
    await expect(page.getByRole("option")).toHaveCount(0)
    await modal.getByLabel("Nama Produk Offer *").fill(offer)
    await modal.getByLabel("Nama Produk Offer *").press("Escape")
    await modal.getByLabel("Kode IMPA Offer").fill("790269")
    await modal.getByLabel("Jumlah Produk *").fill("5")
    await expect(modal).toContainText("dicetak di Surat Jalan dan Invoice")
    await modal.getByRole("button", { name: "Simpan Perubahan" }).click()
    await expect(modal).toBeHidden()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Simpan", exact: true }).click()

    await expect(page).toHaveURL(new RegExp(`/purchase-orders/${q.id}$`))
    await expect
      .poll(async () => {
        const items = await api<PurchaseOrderItemRow[]>("GET", `/purchase-orders/${po.id}/items`)
        const l = items.find((it) => it.itemType === "product")
        return [
          l?.requestedName,
          l?.itemName,
          l?.itemCode,
          l?.qty,
          l?.quotationItemId !== undefined,
        ]
      })
      .toEqual([request, offer, "790269", "5.00", true])
    // Request and offer side by side.
    const main = page.locator("main")
    await expect(main.getByRole("columnheader", { name: "Permintaan Klien" })).toBeVisible()
    await expect(main).toContainText(request)
    await expect(main).toContainText(offer)

    await page.goto(`/purchase-orders/${q.id}/edit`)
    await page.getByRole("button", { name: "Ubah produk 1" }).click()
    await expect(modal.getByLabel("Nama Produk Request *")).toHaveValue(request)
    await expect(modal.getByLabel("Nama Produk Offer *")).toHaveValue(offer)
    await expect(modal.getByLabel("Kode IMPA Offer")).toHaveValue("790269")
  })

  test("a line kept at qty 0 in the PO editor is saved at 0", async ({ page, seed }) => {
    const { q, po } = await acceptedPo(seed)

    await page.goto(`/purchase-orders/${q.id}/edit`)
    await page.getByRole("button", { name: "Ubah produk 1" }).click()
    const modal = page.getByRole("dialog", { name: "Ubah Produk PO" })
    await modal.getByLabel("Jumlah Produk *").fill("0")
    await modal.getByRole("button", { name: "Simpan Perubahan" }).click()
    await expect(modal).toBeHidden()
    // A PO line may stay at 0.
    await expect(page.locator("main").getByText("Jumlah harus")).toHaveCount(0)
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Simpan", exact: true }).click()

    await expect(page).toHaveURL(new RegExp(`/purchase-orders/${q.id}$`))
    await expect
      .poll(async () => {
        const items = await api<PurchaseOrderItemRow[]>("GET", `/purchase-orders/${po.id}/items`)
        return Number(items.find((it) => it.itemType === "product")?.qty)
      })
      .toBe(0)
    // Stored 0 is not flagged.
    await page.goto(`/purchase-orders/${q.id}/edit`)
    await expect(page.getByRole("button", { name: "Ubah produk 1" })).toBeVisible()
    await expect(page.locator("main").getByText("Jumlah harus")).toHaveCount(0)
  })
})

test.describe("purchase order file", () => {
  test("uploading moves a pending PO to uploaded and removing moves it back", async ({
    page,
    seed,
  }) => {
    const { q } = await acceptedPo(seed, { poNumber: null })
    const clientPo = `${seed.prefix}-PO-KLIEN`

    await page.goto(`/purchase-orders/${q.id}`)
    await expect(page.getByRole("button", { name: "Pending", exact: true })).toBeVisible()
    // Client PO number starts empty.
    await expect(
      page.getByRole("heading", { name: "Purchase Order Belum ada No. PO" }),
    ).toBeVisible()
    await page.getByRole("button", { name: "Unggah Berkas" }).click()
    const modal = page.getByRole("dialog", { name: /Unggah Berkas PO/ })
    const upload = modal.getByRole("button", { name: "Unggah", exact: true })
    await expect(upload).toBeDisabled()
    await modal.getByLabel("Nomor PO").fill(clientPo)
    await modal.locator('input[type="file"]').setInputFiles(pdfFile("po-klien.pdf"))
    await upload.click()
    await expect(modal).toBeHidden()

    await expect(page.getByRole("heading", { name: `Purchase Order ${clientPo}` })).toBeVisible()
    await expect(page.getByText("po-klien.pdf", { exact: true })).toBeVisible()
    await expect(page.getByRole("button", { name: "PO Diunggah", exact: true })).toBeVisible()
    await expect(page.getByText("Berkas PO diunggah")).toBeVisible()
    expect((await seed.poByQuotation(q.id)).status).toBe("UPLOADED")

    await page.getByRole("button", { name: "Hapus Berkas" }).click()
    const confirm = page.getByRole("dialog", { name: "Hapus Berkas PO?" })
    await confirm.getByRole("button", { name: "Hapus Berkas" }).click()
    await expect(confirm).toBeHidden()
    await expect(page.getByText("Belum ada berkas PO yang diunggah")).toBeVisible()
    await expect(page.getByRole("button", { name: "Pending", exact: true })).toBeVisible()
    await expect(page.getByText("Berkas PO dihapus")).toBeVisible()
    expect((await seed.poByQuotation(q.id)).status).toBe("PENDING")
  })

  // Fixture fails on any CSP refusal.
  test("the file preview frames the PDF from a blob and drops it on close", async ({
    page,
    seed,
  }) => {
    const { q, po } = await acceptedPo(seed)
    await seed.attachPoFile(po, "lembar-po.pdf")

    await page.goto(`/purchase-orders/${q.id}`)
    await page.getByRole("button", { name: "Lihat Berkas" }).click()
    const dialog = page.getByRole("dialog", { name: "Pratinjau Berkas PO" })
    const frame = dialog.locator('iframe[title="lembar-po.pdf"]')
    await expect(frame).toHaveAttribute("src", /^blob:/)
    await expect(dialog.getByRole("button", { name: "Buka di Tab Baru" })).toBeEnabled()
    await expect(dialog.getByRole("button", { name: "Unduh Berkas" })).toBeVisible()

    // Closing unmounts the frame, revoking its URL.
    await dialog.getByRole("button", { name: "Tutup" }).click()
    await expect(dialog).toBeHidden()
    await expect(page.locator("iframe")).toHaveCount(0)
  })

  test("the file preview shows a photographed PO as an image", async ({ page, seed }) => {
    const { q, po } = await acceptedPo(seed)
    await seed.attachPoFile(po, "foto-po.png", { body: tinyPng, type: "image/png" })

    await page.goto(`/purchase-orders/${q.id}`)
    await page.getByRole("button", { name: "Lihat Berkas" }).click()
    const dialog = page.getByRole("dialog", { name: "Pratinjau Berkas PO" })
    const img = dialog.getByRole("img", { name: "foto-po.png" })
    await expect(img).toHaveAttribute("src", /^blob:/)
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1)
    await expect(dialog.getByRole("button", { name: "Buka di Tab Baru" })).toHaveCount(0)
  })

  test("a spreadsheet PO offers only the download", async ({ page, seed }) => {
    const { q, po } = await acceptedPo(seed)
    await seed.attachPoFile(po, "po-klien.xlsx", {
      body: "PK",
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    })

    await page.goto(`/purchase-orders/${q.id}`)
    await expect(page.getByText("po-klien.xlsx", { exact: true })).toBeVisible()
    await expect(page.getByRole("button", { name: "Unduh Berkas" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Lihat Berkas" })).toHaveCount(0)
  })
})

test.describe("purchase order status", () => {
  test("the on progress move is refused until client data and vendor reach are complete", async ({
    page,
    seed,
  }) => {
    const client = await seed.client({ complete: false })
    const vendor = await seed.vendor({ complete: false })
    clearVendorStoreUrl(vendor.id)
    const item = await seed.item({ vendor, cost: 10_000 })
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 15_000 }] })
    const po = await seed.accept(q.id)
    await seed.attachPoFile(po)

    await page.goto(`/purchase-orders/${q.id}`)
    await choosePoStatus(page, "PO Diunggah", "Dalam Progres")
    const modal = page.getByRole("dialog", { name: "Data Belum Lengkap" })
    await expect(modal).toBeVisible()
    await expect(modal.getByRole("link", { name: client.name })).toHaveAttribute(
      "href",
      `/clients/${client.id}`,
    )
    await expect(modal.getByRole("link", { name: vendor.name })).toHaveAttribute(
      "href",
      `/vendors/${vendor.id}`,
    )
    await expect(modal.getByRole("listitem").getByText("NPWP", { exact: true })).toBeVisible()
    const vendorGaps = modal.getByRole("listitem").filter({ hasText: vendor.name })
    await expect(
      vendorGaps.getByText("Telepon, Email, Link Toko atau Alamat", { exact: true }),
    ).toBeVisible()
    await modal.getByRole("button", { name: "Mengerti" }).click()
    await expect(modal).toBeHidden()
    expect((await seed.poByQuotation(q.id)).status).toBe("UPLOADED")
  })

  test("the detail names what blocks the on progress move before it is tried", async ({
    page,
    seed,
  }) => {
    const client = await seed.client({ complete: false })
    const { q, po } = await acceptedPo(seed, { client })
    await seed.attachPoFile(po)

    await page.goto(`/purchase-orders/${q.id}`)
    const notice = page
      .getByRole("status")
      .filter({ hasText: "PO belum bisa diubah ke Dalam Progres." })
    await expect(notice).toBeVisible()
    await expect(notice).toContainText(`Data klien ${client.name} belum lengkap: NPWP`)
    await notice.getByRole("button", { name: "Lihat dan Lengkapi" }).click()
    const modal = page.getByRole("dialog", { name: "Data Belum Lengkap" })
    await expect(modal.getByRole("link", { name: client.name })).toHaveAttribute(
      "href",
      `/clients/${client.id}`,
    )
    expect((await seed.poByQuotation(q.id)).status).toBe("UPLOADED")
  })

  test("the PO editor opens the line it is pointed at", async ({ page, seed }) => {
    const { q, po } = await acceptedPo(seed)
    const [line] = (
      await api<{ id: number; itemType: string }[]>("GET", `/purchase-orders/${po.id}/items`)
    ).filter((l) => l.itemType === "product")
    await page.goto(`/purchase-orders/${q.id}/edit?step=1&line=${line.id}`)
    await expect(page.getByRole("dialog", { name: "Ubah Produk PO" })).toBeVisible()
  })

  test("the on progress move asks for the client's PO number and its link opens the form", async ({
    page,
    seed,
  }) => {
    const { q, po } = await acceptedPo(seed, { poNumber: null })
    await seed.attachPoFile(po)
    const clientPo = `${seed.prefix}-PO-77`

    await page.goto(`/purchase-orders/${q.id}`)
    await choosePoStatus(page, "PO Diunggah", "Dalam Progres")
    const gate = page.getByRole("dialog", { name: "Data Belum Lengkap" })
    await expect(
      gate.getByRole("listitem").getByText("No. PO Klien", { exact: true }),
    ).toBeVisible()
    await gate.getByRole("button", { name: "Isi No. PO" }).click()
    await expect(gate).toBeHidden()

    const details = page.getByRole("dialog", { name: /Ubah Detail Purchase Order/ })
    await details.getByLabel("Nomor PO").fill(clientPo)
    await details.getByRole("button", { name: "Simpan", exact: true }).click()
    await expect(details).toBeHidden()
    await expect(page.getByRole("heading", { name: `Purchase Order ${clientPo}` })).toBeVisible()

    // Refused move stays picked, now passes.
    await expect(page.getByRole("button", { name: "Dalam Progres", exact: true })).toBeVisible()
    await page.getByRole("button", { name: "Simpan Data" }).click()
    await expect(page).toHaveURL(/\/purchase-orders$/)
    const saved = await seed.poByQuotation(q.id)
    expect(saved.status).toBe("ON_PROGRESS")
    expect(saved.poNumber).toBe(clientPo)
  })

  test("the delivered move is refused when client data emptied after on progress", async ({
    page,
    seed,
  }) => {
    const { client, q, po } = await acceptedPo(seed)
    await seed.attachPoFile(po)
    await seed.setPoStatus(po.id, "ON_PROGRESS")
    const stored = await api<Record<string, unknown>>("GET", `/clients/${client.id}`)
    await api("PUT", `/clients/${client.id}`, { ...stored, npwp: null })

    await page.goto(`/purchase-orders/${q.id}`)
    await choosePoStatus(page, "Dalam Progres", "Dikirim")
    const modal = page.getByRole("dialog", { name: "Data Belum Lengkap" })
    await expect(modal).toBeVisible()
    await expect(modal.getByText("Dikirim", { exact: true })).toBeVisible()
    await expect(modal.getByRole("link", { name: client.name })).toHaveAttribute(
      "href",
      `/clients/${client.id}`,
    )
    await expect(modal.getByRole("listitem").getByText("NPWP", { exact: true })).toBeVisible()
    await modal.getByRole("button", { name: "Mengerti" }).click()
    await expect(modal).toBeHidden()
    expect((await seed.poByQuotation(q.id)).status).toBe("ON_PROGRESS")
  })

  test("the first delivery note download issues its number", async ({ page, seed }) => {
    const { client, q, po } = await acceptedPo(seed)
    await seed.attachPoFile(po)
    await stubDeliveryNote(page, po.id)

    await page.goto(`/purchase-orders/${q.id}`)
    await expect(page.getByRole("button", { name: "Unduh Surat Jalan" })).toBeDisabled()
    await choosePoStatus(page, "PO Diunggah", "Dalam Progres")
    await expect(page).toHaveURL(/\/purchase-orders$/)

    // Dalam Progres issues no number.
    const working = await seed.poByQuotation(q.id)
    expect(working.status).toBe("ON_PROGRESS")
    expect(working.deliveryNoteNumber).toBeFalsy()
    await page.getByPlaceholder("Cari nomor PO atau klien...").fill(seed.prefix)
    const row = page.getByRole("row", { name: new RegExp(client.name) })
    await expect(row).toContainText("Dalam Progres")
    const button = row.getByRole("button", { name: `Unduh Surat Jalan ${working.poNumber}` })
    await expect(button).toBeEnabled()
    const download = page.waitForEvent("download")
    await button.click()
    const file = await download

    const saved = await seed.poByQuotation(q.id)
    expect(saved.deliveryNoteNumber).toBeTruthy()
    // First file is named after the number.
    expect(file.suggestedFilename()).toBe(
      `${saved.deliveryNoteNumber?.replace(/[^A-Za-z0-9._-]/g, "_")}.pdf`,
    )
    // Note dated the WIB day issued.
    const todayWib = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" })
    expect(saved.deliveryNoteDate?.slice(0, 10)).toBe(todayWib)

    await page.goto(`/purchase-orders/${q.id}`)
    await expect(
      page.getByText(`Surat Jalan ${saved.deliveryNoteNumber}`, { exact: true }),
    ).toBeVisible()
    // The history names who issued it.
    await expect(
      page.getByText(`Nomor Surat Jalan ${saved.deliveryNoteNumber} diterbitkan`),
    ).toBeVisible()
    await expect(page.getByRole("button", { name: "Unduh Surat Jalan" })).toBeEnabled()
    const menu = page.getByRole("button", { name: "Dalam Progres", exact: true })
    await menu.click()
    await expect(page.getByRole("menuitemradio", { name: "Dikirim", exact: true })).toBeVisible()
    await expect(page.getByRole("menuitemradio", { name: "Dibatalkan", exact: true })).toBeVisible()
  })

  test("the delivered move delivers the PO and locks its lines", async ({ page, seed }) => {
    const { q, po } = await acceptedPo(seed)
    await seed.attachPoFile(po)
    await seed.setPoStatus(po.id, "ON_PROGRESS")

    await page.goto(`/purchase-orders/${q.id}`)
    await choosePoStatus(page, "Dalam Progres", "Dikirim")
    await expect(page).toHaveURL(/\/purchase-orders$/)
    expect((await seed.poByQuotation(q.id)).status).toBe("DELIVERED")

    await page.goto(`/purchase-orders/${q.id}`)
    // Header links the issued invoice.
    const delivered = await seed.poByQuotation(q.id)
    expect(delivered.invoiceNo).toBeTruthy()
    const invoiceLink = page.getByRole("link", { name: delivered.invoiceNo ?? "" })
    await expect(invoiceLink).toHaveAttribute("href", `/invoices/${q.id}`)
    await expect(page.getByRole("button", { name: "Dikirim", exact: true })).toBeDisabled()
    await expect(
      page.getByText("Kalau klien membatalkan, siapkan berita acaranya dulu."),
    ).toBeVisible()
    await expect(page.getByRole("button", { name: "Ubah", exact: true })).toBeDisabled()
    // Only number and date stay editable.
    await expect(page.getByRole("button", { name: "Hapus Berkas" })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Ubah Detail" })).toBeVisible()
    await page.goto(`/purchase-orders/${q.id}/edit`)
    await expect(page.getByText("Purchase Order Tidak Dapat Diubah")).toBeVisible()
  })

  test("the cancelled move needs a reason and locks the PO", async ({ page, seed }) => {
    const { q } = await acceptedPo(seed)
    const reason = `${seed.prefix} klien membatalkan pesanan`

    await page.goto(`/purchase-orders/${q.id}`)
    // Cancelling is the only manual move.
    await page.getByRole("button", { name: "Pending", exact: true }).click()
    await expect(page.getByRole("menuitemradio")).toHaveText(["Pending", "Dibatalkan"])
    await page.getByRole("menuitemradio", { name: "Dibatalkan", exact: true }).click()
    await page.getByRole("button", { name: "Simpan Data" }).click()

    const modal = page.getByRole("dialog", { name: "Ubah Status Menjadi Dibatalkan" })
    const save = modal.getByRole("button", { name: "Simpan", exact: true })
    await expect(save).toBeDisabled()
    await modal.getByLabel(/Alasan/).fill(reason)
    await save.click()
    await expect(page).toHaveURL(/\/purchase-orders$/)
    expect((await seed.poByQuotation(q.id)).status).toBe("CANCELLED")
    // The quotation stays accepted.
    expect((await seed.getQuotation(q.id)).status).toBe("accepted")

    await page.goto(`/purchase-orders/${q.id}`)
    await expect(page.getByText("Status ini sudah final dan tidak dapat diubah.")).toBeVisible()
    await expect(page.getByRole("button", { name: "Dibatalkan", exact: true })).toBeDisabled()
    await expect(page.getByRole("button", { name: "Ubah", exact: true })).toBeDisabled()
    await expect(page.getByText(reason)).toBeVisible()

    await page.goto(`/purchase-orders/${q.id}/edit`)
    await expect(page.getByText("Purchase Order Tidak Dapat Diubah")).toBeVisible()
  })
})

test.describe("purchase order after invoicing", () => {
  test("a sent invoice freezes the PO number and date", async ({ page, seed }) => {
    const { q, po } = await acceptedPo(seed)
    const invoice = await seed.deliver(po)
    await page.goto(`/purchase-orders/${q.id}`)
    // Draft invoice, number and date editable.
    await expect(page.getByRole("button", { name: "Ubah Detail" })).toBeVisible()

    await api("PATCH", `/invoices/${invoice.id}/status`, { status: "sent" })
    await page.reload()
    // Filed PO file cannot change.
    await expect(page.getByRole("heading", { name: `Purchase Order ${po.poNumber}` })).toBeVisible()
    await expect(page.getByRole("button", { name: "Ubah Detail" })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Unggah Berkas" })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Ganti Berkas" })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Unduh Berkas" })).toBeVisible()
  })

  test("a cancelled invoice reopens the PO editor until its replacement", async ({
    page,
    seed,
  }) => {
    const { q, po } = await acceptedPo(seed)
    const invoice = await seed.deliver(po)
    await page.goto(`/purchase-orders/${q.id}`)
    const edit = page.getByRole("button", { name: "Ubah", exact: true })
    await expect(edit).toBeDisabled()

    await api("PATCH", `/invoices/${invoice.id}/status`, {
      status: "cancelled",
      note: "Salah jumlah",
    })
    await page.reload()
    await expect(edit).toBeEnabled()
    await edit.click()
    await expect(page).toHaveURL(new RegExp(`/purchase-orders/${q.id}/edit$`))
    await expect(page.getByRole("heading", { name: "Ubah Purchase Order" })).toBeVisible()

    await api("POST", `/invoices/${invoice.id}/replacement`)
    await page.goto(`/purchase-orders/${q.id}`)
    await expect(edit).toBeDisabled()
    await page.goto(`/purchase-orders/${q.id}/edit`)
    await expect(page.getByText("Purchase Order Tidak Dapat Diubah")).toBeVisible()
  })

  test("a cancel in the UI lets the PO editor correct what the replacement bills", async ({
    page,
    seed,
  }) => {
    const { q, po } = await acceptedPo(seed)
    const invoice = await seed.deliver(po)
    const bar = page.getByRole("region", { name: "Status Invoice" })

    await test.step("cancel the invoice on its page", async () => {
      await page.goto(`/invoices/${q.id}`)
      await bar.getByRole("button", { name: "Batalkan Invoice" }).click()
      const dialog = page.getByRole("dialog", { name: "Batalkan Invoice" })
      await dialog.getByLabel("Alasan Pembatalan").fill("Salah jumlah")
      await dialog.getByRole("button", { name: "Batalkan Invoice", exact: true }).click()
      await expect(dialog).toBeHidden()
      // No Pengganti yet, lines stay open.
      await expect(bar.getByRole("button", { name: "Terbitkan Pengganti" })).toBeVisible()
    })

    await test.step("correct the quantity in the PO editor", async () => {
      await page.goto(`/purchase-orders/${q.id}`)
      await page.getByRole("button", { name: "Ubah", exact: true }).click()
      await expect(page).toHaveURL(new RegExp(`/purchase-orders/${q.id}/edit$`))
      await page.getByRole("button", { name: "Ubah produk 1" }).click()
      const modal = page.getByRole("dialog", { name: "Ubah Produk PO" })
      await modal.getByLabel("Jumlah Produk *").fill("1")
      await modal.getByRole("button", { name: "Simpan Perubahan" }).click()
      await expect(modal).toBeHidden()
      await page.getByRole("button", { name: "Lanjut" }).click()
      await page.getByRole("button", { name: "Lanjut" }).click()
      await page.getByRole("button", { name: "Simpan", exact: true }).click()
      await expect(page).toHaveURL(new RegExp(`/purchase-orders/${q.id}$`))
      await expect
        .poll(async () => (await seed.poByQuotation(q.id)).poProductTotal)
        .toBe("100000.00")
    })

    await test.step("the replacement bills the corrected line and relocks it", async () => {
      await page.goto(`/invoices/${q.id}`)
      await bar.getByRole("button", { name: "Terbitkan Pengganti" }).click()
      const dialog = page.getByRole("dialog", { name: "Terbitkan Invoice Pengganti" })
      await dialog.getByRole("button", { name: "Terbitkan Pengganti", exact: true }).click()
      await expect(dialog).toBeHidden()
      await expect(bar.getByText(`Menggantikan ${invoice.invoiceNo}`)).toBeVisible()

      const next = await api<InvoiceDetail>("GET", `/invoices/by-quotation/${q.id}`)
      const corrected = await seed.poByQuotation(q.id)
      expect(next.id).not.toBe(invoice.id)
      expect(next.total).toBe(corrected.poGrandTotal)
      expect(next.total).not.toBe(invoice.total)
      const breakdown = page.getByRole("heading", { name: "Rincian Biaya" }).locator("xpath=..")
      await expect(
        breakdown
          .getByText("Grand Total", { exact: true })
          .locator("xpath=following-sibling::*[1]"),
      ).toHaveText(rupiah(Number(next.total)))

      await page.goto(`/purchase-orders/${q.id}`)
      await expect(page.getByRole("button", { name: "Ubah", exact: true })).toBeDisabled()
    })
  })
})

// Second line ships elsewhere, noted on note.
async function onProgressPoWithDestinations(seed: SalesSeed) {
  const client = await seed.client()
  const vendor = await seed.vendor()
  const rope = await seed.item({ vendor, cost: 60_000 })
  const paint = await seed.item({ vendor, cost: 10_000 })
  const q = await seed.quotation({
    client,
    lines: [
      { item: rope, qty: 3, price: 100_000 },
      { item: paint, qty: 1, price: 20_000, dest: "Gudang Cakung Blok C7, Jakarta Timur" },
    ],
  })
  const po = await seed.accept(q.id)
  await seed.attachPoFile(po)
  await seed.setPoStatus(po.id, "ON_PROGRESS")
  return { q, po }
}

// Stub the PDF, CI has no lualatex.
async function stubDeliveryNote(page: Page, poId: number): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined })
  })
  await page.route(`**/api/v1/purchase-orders/${poId}/delivery-note.pdf`, async (route) => {
    const response = await route.fetch()
    await route.fulfill({
      response,
      status: 200,
      contentType: "application/pdf",
      body: "%PDF-1.7\n%%EOF\n",
    })
  })
}

test.describe("purchase order delivery note", () => {
  test("notes saved before the download stay for the reprint", async ({ page, seed }) => {
    const { q, po } = await onProgressPoWithDestinations(seed)
    await stubDeliveryNote(page, po.id)

    await page.goto(`/purchase-orders/${q.id}`)
    await page.getByRole("button", { name: "Unduh Surat Jalan" }).click()
    const dialog = page.getByRole("dialog", { name: "Unduh Surat Jalan" })
    const notes = dialog.getByRole("textbox")
    await expect(notes).toHaveCount(2)
    await expect(notes.nth(0)).toHaveValue("")
    await expect(notes.nth(1)).toHaveValue("Deliver to: Gudang Cakung Blok C7, Jakarta Timur")
    await expect(dialog.getByRole("button", { name: "Unduh", exact: true })).toBeVisible()

    await notes.nth(0).fill("Serahkan ke mualim")
    const download = page.waitForEvent("download")
    await dialog.getByRole("button", { name: "Simpan dan Unduh" }).click()
    const file = await download
    expect(file.suggestedFilename()).toMatch(/\.pdf$/)
    await expect(dialog).toBeHidden()

    const lines = await api<PurchaseOrderItemRow[]>("GET", `/purchase-orders/${po.id}/items`)
    expect(lines.filter((l) => l.itemType === "product").map((l) => l.dnNote)).toEqual([
      "Serahkan ke mualim",
      "Deliver to: Gudang Cakung Blok C7, Jakarta Timur",
    ])

    // Reprint shows saved notes, saves nothing.
    const { rowVersion } = await seed.poByQuotation(q.id)
    await page.getByRole("button", { name: "Unduh Surat Jalan" }).click()
    await expect(notes.nth(0)).toHaveValue("Serahkan ke mualim")
    const again = page.waitForEvent("download")
    await dialog.getByRole("button", { name: "Unduh", exact: true }).click()
    await again
    await expect(dialog).toBeHidden()
    expect((await seed.poByQuotation(q.id)).rowVersion).toBe(rowVersion)
  })

  test("a note saved elsewhere meanwhile is refused in the dialog", async ({ page, seed }) => {
    const { q, po } = await onProgressPoWithDestinations(seed)
    await stubDeliveryNote(page, po.id)

    await page.goto(`/purchase-orders/${q.id}`)
    await page.getByRole("button", { name: "Unduh Surat Jalan" }).click()
    const dialog = page.getByRole("dialog", { name: "Unduh Surat Jalan" })
    await dialog.getByRole("textbox").nth(0).fill("Serahkan ke mualim")
    await seed.setPoNumber(await seed.poByQuotation(q.id), `${po.poNumber}-B`)
    await dialog.getByRole("button", { name: "Simpan dan Unduh" }).click()
    await expect(dialog.getByRole("alert")).toHaveText(
      "Data PO ini baru saja berubah. Tutup lalu buka lagi untuk melihat yang terbaru.",
    )
    await expect(dialog).toBeVisible()
  })

  test.describe("as finance", () => {
    test.use({ session: "finance" })

    test("the delivery note downloads with no notes dialog", async ({ page, seed }) => {
      const { q, po } = await onProgressPoWithDestinations(seed)
      await stubDeliveryNote(page, po.id)

      await page.goto(`/purchase-orders/${q.id}`)
      const download = page.waitForEvent("download")
      await page.getByRole("button", { name: "Unduh Surat Jalan" }).click()
      await download
      await expect(page.getByRole("dialog")).toHaveCount(0)
    })
  })
})

test.describe("purchase order list", () => {
  test("the cancelled filter keeps only the cancelled PO", async ({ page, seed }) => {
    const { client, po } = await acceptedPo(seed)
    const other = await acceptedPo(seed, { client })
    await seed.setPoStatus(other.po.id, "CANCELLED", "Pesanan ganda")

    await page.goto("/purchase-orders")
    await page.getByPlaceholder("Cari nomor PO atau klien...").fill(seed.prefix)
    const rows = page.getByRole("row", { name: new RegExp(client.name) })
    await expect(rows).toHaveCount(2)
    await page.getByRole("button", { name: "Filter", exact: true }).click()
    const filter = page.getByRole("dialog", { name: "Filter Purchase Order" })
    await filter.getByRole("button", { name: "Dibatalkan" }).click()
    await filter.getByRole("button", { name: "Terapkan" }).click()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText("Dibatalkan")
    await expect(rows.getByRole("link", { name: other.po.poNumber ?? "" })).toHaveAttribute(
      "href",
      `/purchase-orders/${other.q.id}`,
    )
    expect(po.id).not.toBe(other.po.id)
  })

  // Every chip removes its own filter.
  test("the total chip on the PO list can be removed", async ({ page, seed }) => {
    const { client } = await acceptedPo(seed)
    await page.goto("/purchase-orders")
    await page.getByPlaceholder("Cari nomor PO atau klien...").fill(seed.prefix)
    const rows = page.getByRole("row", { name: new RegExp(client.name) })
    await expect(rows).toHaveCount(1)
    await page.getByRole("button", { name: "Filter", exact: true }).click()
    const filter = page.getByRole("dialog", { name: "Filter Purchase Order" })
    await filter.getByLabel("Min Total").fill("999999999999")
    await filter.getByRole("button", { name: "Terapkan" }).click()
    await expect(rows).toHaveCount(0)
    await page.getByRole("button", { name: /^Hapus filter Total/ }).click()
    await expect(rows).toHaveCount(1)
  })
})

// Gate names only the address gaps.
async function addresslessQuotation(page: Page, seed: SalesSeed): Promise<number> {
  const vendor = await seed.vendor()
  const item = await seed.item({ vendor, cost: 40_000 })
  const name = seed.name("Klien Tanpa Alamat")

  await page.goto("/quotations/add")
  await page.getByRole("button", { name: "Tambah Klien Baru" }).click()
  const modal = page.getByRole("dialog", { name: "Tambah Klien" })
  await modal.getByLabel("Nama Perusahaan *").fill(name)
  await expect(modal.getByLabel("Alamat (Opsional)")).toHaveValue("")
  await expect(modal.getByText("Wajib diisi sebelum PO diproses")).toBeVisible()
  await modal.getByLabel("Nama Narahubung *").fill(`${seed.prefix} Narahubung`)
  await modal.getByLabel("Email").fill(`${seed.prefix.toLowerCase()}.alamat@example.com`)
  await modal.getByLabel("NPWP (Opsional)").fill("0123456789012345")
  await modal.getByRole("button", { name: "Simpan Data" }).click()
  await expect(modal).toBeHidden()
  await seed.adopt("client", name)

  await page.getByRole("button", { name: "Tambah Produk" }).click()
  const product = page.getByRole("dialog", { name: "Tambah Produk ke Quotation" })
  await product.getByLabel("Nama Produk Request *").fill(item.name)
  await product.getByLabel("Nama Produk Offer *").fill(item.name)
  await page.getByRole("option", { name: item.name }).click()
  await product.getByLabel("Jumlah Produk *").fill("2")
  await product.getByLabel("Nama Vendor *").click()
  await page.getByRole("option", { name: new RegExp(vendor.name) }).click()
  await product.getByLabel("Harga Jual Satuan *").fill("60000")
  await product.getByRole("button", { name: "Simpan Data" }).click()
  await expect(product).toBeHidden()
  await page.getByRole("button", { name: "Lanjut" }).click()

  // Address is optional for days and cost.
  await expect(page.getByLabel("Alamat Lengkap (Opsional)")).toHaveValue("")
  await page.getByLabel("Waktu Pengiriman (Hari) *").fill("5")
  await page.getByLabel("Biaya Pengiriman *").fill("75000")
  // Short address refused, days and cost kept.
  const address = page.getByLabel("Alamat Lengkap (Opsional)")
  await address.fill("Jl.")
  await expect(
    page.getByText("Alamat harus minimal 10 karakter dan mengandung huruf."),
  ).toBeVisible()
  await address.fill("")
  await expect(page.getByLabel("Waktu Pengiriman (Hari) *")).toHaveValue("5")
  await expect(page.getByLabel("Biaya Pengiriman *")).toHaveValue("75.000")
  await page.getByRole("button", { name: "Lanjut" }).click()

  await page.getByLabel("Syarat Pembayaran *").fill("30")
  await page.getByLabel("Masa Berlaku (Hari) *").fill("14")
  await expect(
    page
      .getByText("Alamat Pengiriman Barang", { exact: true })
      .locator("xpath=following-sibling::*[1]"),
  ).toHaveText("Belum diisi")
  await page.getByRole("button", { name: "Buat Quotation" }).click()

  await expect(page).toHaveURL(/\/quotations$/)
  await page.getByPlaceholder("Cari nomor quotation atau klien...").fill(seed.prefix)
  const row = page.getByRole("row", { name: new RegExp(name) })
  await expect(row).toHaveCount(1)
  const id = idFrom(await row.getByRole("link").first().getAttribute("href"))
  seed.track("quotation", id)
  return id
}

test.describe("purchase order address gaps", () => {
  test("a quotation saved without addresses lists each gap at the on progress move", async ({
    page,
    seed,
  }) => {
    const qid = await addresslessQuotation(page, seed)
    const po = await seed.accept(qid)
    await seed.attachPoFile(po)

    await page.goto(`/purchase-orders/${qid}`)
    await choosePoStatus(page, "PO Diunggah", "Dalam Progres")
    const modal = page.getByRole("dialog", { name: "Data Belum Lengkap" })
    await expect(modal).toBeVisible()
    const client = await api<{ id: number; name: string }>("GET", `/clients/${po.companyClientId}`)
    await expect(modal.getByRole("link", { name: client.name })).toHaveAttribute(
      "href",
      `/clients/${client.id}`,
    )
    await expect(modal.getByRole("listitem").getByText("Alamat", { exact: true })).toBeVisible()
    // PO address is set in Ubah PO.
    await expect(modal.getByRole("link", { name: "Ubah PO", exact: true })).toHaveAttribute(
      "href",
      `/purchase-orders/${qid}/edit?step=2`,
    )
    await expect(
      modal.getByRole("listitem").getByText("Alamat Pengiriman", { exact: true }),
    ).toHaveCount(1)
    await modal.getByRole("button", { name: "Mengerti" }).click()
    expect((await seed.poByQuotation(qid)).status).toBe("UPLOADED")
  })

  test("filling each gap through its link lets the PO reach on progress", async ({
    page,
    seed,
  }) => {
    // Covers client edit, Ubah PO, 2 moves.
    test.slow()
    const qid = await addresslessQuotation(page, seed)
    const po = await seed.accept(qid)
    await seed.attachPoFile(po)

    await page.goto(`/purchase-orders/${qid}`)
    await choosePoStatus(page, "PO Diunggah", "Dalam Progres")
    const modal = page.getByRole("dialog", { name: "Data Belum Lengkap" })
    const client = await api<{ id: number; name: string }>("GET", `/clients/${po.companyClientId}`)
    await modal.getByRole("link", { name: client.name }).click()
    await expect(page).toHaveURL(new RegExp(`/clients/${client.id}$`))
    await page.getByLabel("Alamat Rinci").fill("Jl. Pelabuhan Raya No. 12, Tanjung Priok")
    await page.getByRole("button", { name: "Simpan Perubahan" }).click()
    await expect
      .poll(async () => (await api<{ address?: string }>("GET", `/clients/${client.id}`)).address)
      .toBe("Jl. Pelabuhan Raya No. 12, Tanjung Priok")

    await page.goto(`/purchase-orders/${qid}`)
    await choosePoStatus(page, "PO Diunggah", "Dalam Progres")
    await modal.getByRole("link", { name: "Ubah PO", exact: true }).click()
    // The link opens the shipping step.
    await expect(page).toHaveURL(new RegExp(`/purchase-orders/${qid}/edit\\?step=2$`))
    const days = page.getByLabel("Waktu Pengiriman (Hari) *")
    const cost = page.getByLabel("Biaya Pengiriman *")
    await expect(days).toHaveValue("5")
    await expect(cost).toHaveValue("75.000")
    // Type by key, charge must survive.
    await page
      .getByLabel("Alamat Lengkap (Opsional)")
      .pressSequentially("Jl. Pelabuhan Raya No. 12, Tanjung Priok")
    await expect(days).toHaveValue("5")
    await expect(cost).toHaveValue("75.000")
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Simpan", exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/purchase-orders/${qid}$`))

    await choosePoStatus(page, "PO Diunggah", "Dalam Progres")
    await expect(page).toHaveURL(/\/purchase-orders$/)
    expect((await seed.poByQuotation(qid)).status).toBe("ON_PROGRESS")
    // The Rp 75.000 charge survived.
    const lines = await api<{ itemType: string; sellingPrice: string; shippingDays?: number }[]>(
      "GET",
      `/purchase-orders/${po.id}/items`,
    )
    expect(lines.find((l) => l.itemType === "shipping")).toMatchObject({
      sellingPrice: "75000.00",
      shippingDays: 5,
    })

    // In progress, the address cannot clear.
    await page.goto(`/purchase-orders/${qid}/edit`)
    await page.getByRole("button", { name: "Lanjut" }).click()
    const required = page.getByLabel("Alamat Lengkap *")
    await expect(required).toHaveValue("Jl. Pelabuhan Raya No. 12, Tanjung Priok")
    await expect(page.getByText("Wajib diisi selama PO diproses")).toBeVisible()
    await required.fill("")
    await page.getByRole("button", { name: "Lanjut" }).click()
    await expect(page.getByRole("button", { name: "Simpan", exact: true })).toBeDisabled()
    // The summary says why and leads back.
    await expect(
      page.getByText("Alamat pengiriman wajib diisi karena ada produk tanpa alamat tujuan."),
    ).toBeVisible()
    await page.getByRole("button", { name: "Ke Langkah Pengiriman" }).click()
    await expect(page.getByLabel("Alamat Lengkap *")).toBeVisible()
  })

  test("the PO editor saves shipping days on a PO without an address", async ({ page, seed }) => {
    const qid = await addresslessQuotation(page, seed)
    const po = await seed.accept(qid)

    await page.goto(`/purchase-orders/${qid}/edit`)
    await page.getByRole("button", { name: "Lanjut" }).click()
    await expect(page.getByLabel("Alamat Lengkap (Opsional)")).toHaveValue("")
    const days = page.getByLabel("Waktu Pengiriman (Hari) *")
    await expect(days).toBeEnabled()
    await expect(days).toHaveValue("5")
    await days.fill("8")
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Simpan", exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/purchase-orders/${qid}$`))

    const lines = await api<
      { itemType: string; sellingPrice: string; shippingDays?: number; shipDestination?: string }[]
    >("GET", `/purchase-orders/${po.id}/items`)
    const ship = lines.find((l) => l.itemType === "shipping")
    expect(ship).toMatchObject({ sellingPrice: "75000.00", shippingDays: 8 })
    expect(ship?.shipDestination).toBeUndefined()
  })
})

test.describe("purchase order contact gap", () => {
  test("a deactivated contact is re-picked on the PO, then the PO passes", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const replacement = `${seed.prefix} Narahubung Pengganti`
    const replacementId = await seed.contact(client, replacement)
    const { q, po } = await acceptedPo(seed, { client })
    await seed.attachPoFile(po)
    await api("DELETE", `/clients/${client.id}/contacts/${client.contactId}`)

    await page.goto(`/purchase-orders/${q.id}`)
    await choosePoStatus(page, "PO Diunggah", "Dalam Progres")
    const modal = page.getByRole("dialog", { name: "Data Belum Lengkap" })
    await expect(modal.getByRole("listitem").getByText("Narahubung aktif")).toBeVisible()
    // Other client gaps open the client.
    await expect(modal.getByRole("link", { name: client.name })).toHaveAttribute(
      "href",
      `/clients/${client.id}`,
    )
    await modal.getByRole("button", { name: "Ganti Narahubung" }).click()

    // Client stays, only narahubung changes.
    const picker = page.getByRole("dialog", { name: "Ganti Klien" })
    await picker.getByRole("button").filter({ hasText: replacement }).click()
    await picker.getByRole("button", { name: "Simpan Klien" }).click()
    await expect(picker).toBeHidden()
    await expect.poll(async () => (await seed.poByQuotation(q.id)).contactId).toBe(replacementId)
    await expect(page.getByText(`Narahubung diganti menjadi ${replacement}`)).toBeVisible()
    const card = page.getByRole("heading", { name: "Ringkasan Klien" }).locator("xpath=..")
    await expect(
      card.getByText("Narahubung", { exact: true }).locator("xpath=following-sibling::*[1]"),
    ).toHaveText(replacement)

    // Refused move stays picked, now passes.
    await page.getByRole("button", { name: "Simpan Data" }).click()
    await expect(page).toHaveURL(/\/purchase-orders$/)
    expect((await seed.poByQuotation(q.id)).status).toBe("ON_PROGRESS")
  })

  test("a failed contact load says so and retries, never claiming no contacts", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const { q } = await acceptedPo(seed, { client })
    // First load and its retry fail.
    let failures = 2
    await page.route(`**/api/v1/clients/${client.id}/contacts`, (route) => {
      if (failures === 0) return route.fallback()
      failures--
      return route.fulfill({ status: 500, contentType: "application/problem+json", body: "{}" })
    })

    await page.goto(`/quotations/${q.id}`)
    await page.getByRole("button", { name: "Ganti Narahubung" }).click()
    const picker = page.getByRole("dialog", { name: "Ganti Narahubung" })
    await expect(picker.getByRole("alert")).toContainText("Gagal memuat narahubung.")
    await expect(picker.getByText(/belum memiliki narahubung aktif/)).toHaveCount(0)
    await picker.getByRole("button", { name: "Coba Lagi" }).click()
    await expect(
      picker.getByRole("button", { name: new RegExp(`${seed.prefix} Narahubung`) }),
    ).toBeVisible()
    await expect(picker.getByRole("alert")).toHaveCount(0)
  })
})

// Pick a client and narahubung.
async function pickClient(page: Page, client: SeedClient, contact: string): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "Ganti Klien" })
  await dialog.getByRole("textbox", { name: "Cari klien" }).fill(client.name)
  await dialog.getByRole("button").filter({ hasText: client.name }).click()
  await dialog.getByRole("button").filter({ hasText: contact }).click()
  await dialog.getByRole("button", { name: "Simpan Klien" }).click()
}

test.describe("purchase order client", () => {
  test("the heads move an open PO to a sister company and delivery bills it", async ({
    page,
    seed,
  }) => {
    const { client, q } = await acceptedPo(seed)
    const sister = await seed.client({ label: "Klien Saudara" })
    const sari = `${seed.prefix} Ibu Sari`
    const sariId = await seed.contact(sister, sari)

    await page.goto(`/purchase-orders/${q.id}`)
    const card = page.getByRole("heading", { name: "Ringkasan Klien" }).locator("xpath=..")
    await card.getByRole("button", { name: "Ganti Klien" }).click()
    await pickClient(page, sister, sari)
    await expect(page.getByRole("dialog", { name: "Ganti Klien" })).toBeHidden()
    await expect(card.getByRole("link", { name: sister.name })).toHaveAttribute(
      "href",
      `/clients/${sister.id}`,
    )
    await expect(card).toContainText(sari)
    await expect(
      page.getByText(`Klien diganti dari ${client.name} menjadi ${sister.name}`),
    ).toBeVisible()

    const moved = await seed.poByQuotation(q.id)
    expect(moved).toMatchObject({ companyClientId: sister.id, contactId: sariId })
    expect((await seed.getQuotation(q.id)).companyClientId).toBe(client.id)

    // Delivery bills the sister client.
    const invoice = await seed.deliver(moved)
    expect(invoice).toMatchObject({ companyClientId: sister.id, companyName: sister.name })
    expect(invoice.contactName).toBe(sari)
    await page.reload()
    await expect(card.getByRole("link", { name: sister.name })).toBeVisible()
    await expect(card.getByRole("button", { name: "Ganti Klien" })).toHaveCount(0)
  })

  test("a cancelled invoice reopens the client change and the replacement bills the sister company", async ({
    page,
    seed,
  }) => {
    const { client, q, po } = await acceptedPo(seed)
    const invoice = await seed.deliver(po)
    const sister = await seed.client({ label: "Klien Saudara" })
    const sari = `${seed.prefix} Ibu Sari`
    await seed.contact(sister, sari)
    await page.goto(`/purchase-orders/${q.id}`)
    const card = page.getByRole("heading", { name: "Ringkasan Klien" }).locator("xpath=..")
    await expect(card.getByRole("link", { name: client.name })).toBeVisible()
    await expect(card.getByRole("button", { name: "Ganti Klien" })).toHaveCount(0)

    await api("PATCH", `/invoices/${invoice.id}/status`, {
      status: "cancelled",
      note: "Klien salah",
    })
    await page.reload()
    await card.getByRole("button", { name: "Ganti Klien" }).click()
    await pickClient(page, sister, sari)
    await expect(page.getByRole("dialog", { name: "Ganti Klien" })).toBeHidden()
    await expect(card.getByRole("link", { name: sister.name })).toBeVisible()

    const replacement = await api<{
      companyClientId: number
      companyName: string
      contactName?: string
    }>("POST", `/invoices/${invoice.id}/replacement`)
    expect(replacement).toMatchObject({
      companyClientId: sister.id,
      companyName: sister.name,
      contactName: sari,
    })
    await page.reload()
    await expect(card.getByRole("button", { name: "Ganti Klien" })).toHaveCount(0)
  })

  test("a PO number the sister already uses keeps the dialog open", async ({ page, seed }) => {
    const { q, po } = await acceptedPo(seed)
    const sister = await seed.client({ label: "Klien Saudara" })
    await acceptedPo(seed, { client: sister, poNumber: po.poNumber })

    await page.goto(`/purchase-orders/${q.id}`)
    await page.getByRole("button", { name: "Ganti Klien" }).click()
    await pickClient(page, sister, `${seed.prefix} Narahubung`)
    const dialog = page.getByRole("dialog", { name: "Ganti Klien" })
    await expect(dialog.getByRole("alert")).toHaveText(
      "No. PO ini sudah dipakai PO lain milik klien tersebut. Ubah No. PO dulu atau pilih klien lain.",
    )
    await expect(dialog).toBeVisible()
    expect((await seed.poByQuotation(q.id)).companyClientId).not.toBe(sister.id)
  })

  test.describe("as operational input", () => {
    test.use({ session: "operational_input" })

    test("the PO's client is read-only", async ({ page, seed }) => {
      const { client, q } = await acceptedPo(seed)
      await page.goto(`/purchase-orders/${q.id}`)
      const card = page.getByRole("heading", { name: "Ringkasan Klien" }).locator("xpath=..")
      await expect(card.getByRole("link", { name: client.name })).toBeVisible()
      await expect(card.getByRole("button", { name: "Ganti Klien" })).toHaveCount(0)
    })

    // The client PO carries harga jual.
    test("the PO file stays closed", async ({ page, seed }) => {
      const { q, po } = await acceptedPo(seed)
      await seed.attachPoFile(po, "lembar-po.pdf")
      await page.goto(`/purchase-orders/${q.id}`)
      await expect(page.getByText("lembar-po.pdf")).toBeVisible()
      await expect(page.getByRole("button", { name: "Lihat Berkas" })).toHaveCount(0)
      await expect(page.getByRole("button", { name: "Unduh Berkas" })).toHaveCount(0)
    })
  })
})

test.describe("purchase order costs", () => {
  test("the purchases and stock card shows what was bought and what is still open", async ({
    page,
    seed,
    buy,
  }) => {
    const { vendor, item, q, po } = await acceptedPo(seed)
    const [line] = await buy.poLines(po.id)
    const bought = await buy.purchase({
      vendor,
      lines: [{ item, qty: 2, price: 55_000, poItemId: line.id }],
    })

    await page.goto(`/purchase-orders/${q.id}`)
    const section = page.getByRole("region", { name: "Pembelian dan Stok" })
    await expect(section.getByRole("link", { name: "Kelola Pembelian" })).toHaveAttribute(
      "href",
      `/purchases/po/${po.id}`,
    )
    // Changed on the purchases page only.
    await expect(section.getByRole("button")).toHaveCount(0)
    const row = section.getByRole("row").filter({ hasText: item.name })
    await expect(row.getByRole("link", { name: bought.purchaseNo })).toBeVisible()
    await expect(row).toContainText(vendor.name)
    // Cells by column order.
    const cells = row.getByRole("cell")
    await expect(cells.nth(2)).toHaveText("3 PCS")
    await expect(cells.nth(3)).toHaveText("1")
    await expect(cells.nth(4)).toHaveText(rupiah(110_000))

    // Only 1 unit is still open.
    const profit = page.getByRole("region", { name: "Laba PO" })
    await expect(profit.getByRole("columnheader", { name: "Terkini" })).toBeVisible()
    await expect(profit).toContainText("memakai harga beli rencana untuk barang yang belum dibeli")
  })

  test("a stock take covers the line and the PO profit turns actual", async ({
    page,
    seed,
    buy,
  }) => {
    const { item, q, po } = await acceptedPo(seed)
    await buy.opening(item, 5, 50_000)
    const [line] = await buy.poLines(po.id)

    await page.goto(`/purchase-orders/${q.id}`)
    const section = page.getByRole("region", { name: "Pembelian dan Stok" })
    await expect(section).toContainText("Stok tersedia 5 PCS")
    await section.getByRole("link", { name: "Kelola Pembelian" }).click()
    await expect(page.getByRole("cell", { name: /Tersedia 5 PCS/ })).toBeVisible()
    await page.getByRole("button", { name: `Ambil ${item.name} dari stok` }).click()
    const dialog = page.getByRole("dialog", { name: "Ambil dari Stok" })
    await expect(dialog).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(dialog).toBeHidden()

    await buy.take(po.id, line.id, 3)
    // The trail leads back to the PO.
    await page.goBack()
    await page.reload()
    const row = section.getByRole("row").filter({ hasText: item.name })
    await expect(row).toContainText("Diambil dari stok 3 PCS")
    await expect(row.getByRole("cell").nth(3)).toHaveText("0")
    const profit = page.getByRole("region", { name: "Laba PO" })
    await expect(profit.getByRole("columnheader", { name: "Aktual" })).toBeVisible()
    await expect(profit).not.toContainText("memakai harga beli rencana")
  })

  test("a stock return undoes a take", async ({ page, seed, buy }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 10_000 })
    const q = await seed.quotation({ client, lines: [{ item, qty: 5, price: 15_000 }] })
    const po = await seed.accept(q.id)
    await buy.opening(item, 5, 9_000)
    const [line] = await buy.poLines(po.id)
    await buy.take(po.id, line.id, 5)
    await page.goto(`/purchases/po/${po.id}`)
    await page.getByRole("button", { name: `Kembalikan ${item.name} ke stok` }).click()
    const dialog = page.getByRole("dialog", { name: "Kembalikan ke Stok" })
    await dialog.getByLabel(/^Jumlah/).fill("6")
    await dialog.getByRole("button", { name: "Kembalikan" }).click()
    await expect(dialog.getByText("Paling banyak 5 sesuai yang diambil dari stok.")).toBeVisible()
    await dialog.getByLabel(/^Jumlah/).fill("2")
    await dialog.getByRole("button", { name: "Kembalikan" }).click()
    await expect(dialog).toBeHidden()
    await page.goto(`/purchase-orders/${q.id}`)
    await expect(page.getByText(/Dikembalikan ke stok 2 PCS, Rp18\.000/)).toBeVisible()
  })

  test("the PO editor asks before typed changes are lost", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 5, price: 15_000 }] })
    await seed.accept(q.id)
    const menu = page.getByRole("navigation").getByRole("link", { name: "Stock" })
    await page.goto(`/purchase-orders/${q.id}/edit?step=2`)
    await page.getByLabel(/^Alamat Lengkap/).fill("Dermaga 7, Pelabuhan Contoh")
    await menu.click()
    const dialog = page.getByRole("dialog", { name: "Tinggalkan Halaman Ini?" })
    await dialog.getByRole("button", { name: "Tetap di Sini" }).click()
    await expect(page.getByLabel(/^Alamat Lengkap/)).toHaveValue("Dermaga 7, Pelabuhan Contoh")
    // A save leaves without asking.
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Simpan", exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/purchase-orders/${q.id}$`))
    await expect(dialog).toHaveCount(0)
  })

  test("the PO editor names a bought line cut below what was bought", async ({
    page,
    seed,
    buy,
  }) => {
    const { vendor, item, q, po } = await acceptedPo(seed)
    const [line] = await buy.poLines(po.id)
    await buy.purchase({ vendor, lines: [{ item, qty: 2, price: 55_000, poItemId: line.id }] })

    await page.goto(`/purchase-orders/${q.id}/edit`)
    await page.getByRole("button", { name: "Ubah produk 1" }).click()
    const modal = page.getByRole("dialog", { name: "Ubah Produk PO" })
    await modal.getByLabel("Jumlah Produk *").fill("1")
    await modal.getByRole("button", { name: "Simpan Perubahan" }).click()
    await expect(modal).toBeHidden()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByRole("button", { name: "Lanjut" }).click()

    await expect(
      page.getByText(
        "Jumlah baris 1 tidak boleh kurang dari yang sudah dibeli atau diambil dari stok (2 PCS).",
      ),
    ).toBeVisible()
    await expect(page.getByRole("button", { name: "Simpan", exact: true })).toBeDisabled()
    await page.getByRole("button", { name: "Ke Pembelian PO Ini" }).click()
    // The typed qty is given up.
    await page.getByRole("button", { name: "Tinggalkan" }).click()
    await expect(page).toHaveURL(new RegExp(`/purchases/po/${po.id}$`))
    await expect(page.getByRole("heading", { name: "Daftar Barang" })).toBeVisible()
    expect(Number((await buy.poLines(po.id))[0].qty)).toBe(3)
  })
})

test("a total in the trillions never scrolls a small phone sideways", async ({ page, seed }) => {
  const client = await seed.client()
  const item = await seed.item({ vendor: await seed.vendor(), cost: 987_654_321 })
  const q = await seed.quotation({ client, lines: [{ item, qty: 1234, price: 999_999_999 }] })
  await seed.accept(q.id)
  await page.setViewportSize({ width: 320, height: 640 })
  for (const path of [
    `/purchase-orders/${q.id}`,
    `/purchase-orders/${q.id}/edit`,
    `/quotations/${q.id}`,
  ]) {
    await page.goto(path)
    await expect(page.getByText(/^Rp1\.369\./)).toBeVisible()
    const over = await page.locator("main").evaluate((m) => m.scrollWidth - m.clientWidth)
    expect(over, path).toBe(0)
  }
})
