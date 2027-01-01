import { setInvoiceStatus } from "./support/invoices"
import { adminToken, pdfFile } from "./support/sales"
import { expect, test } from "./support/seed"

// Files refused or lost on the way up.

const letter = {
  name: "surat.docx",
  mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  buffer: Buffer.from("PK"),
}

test("a Word file is refused where it is picked, and nothing is sent", async ({ page, seed }) => {
  const client = await seed.client()
  const lines = [{ item: await seed.item(), qty: 1, price: 30_000 }]
  const open = await seed.quotation({ client, lines })
  await seed.accept(open.id)
  const billed = await seed.quotation({ client, lines })
  const invoice = await seed.deliver(await seed.accept(billed.id))
  await setInvoiceStatus(adminToken(), invoice.id, "sent")
  const uploads: string[] = []
  page.on("request", (r) => {
    if (r.method() === "PUT" && r.url().includes("/storage/")) uploads.push(r.url())
  })

  await page.goto(`/purchase-orders/${open.id}`)
  await page.getByRole("button", { name: "Unggah Berkas" }).click()
  const po = page.getByRole("dialog", { name: /Unggah Berkas PO/ })
  await po.locator('input[type="file"]').setInputFiles(letter)
  await expect(po.getByRole("alert")).toHaveText(/^Format .* tidak didukung/)
  await expect(po.getByText("surat.docx")).toHaveCount(0)
  await expect(po.getByRole("button", { name: "Unggah", exact: true })).toBeDisabled()

  await page.goto(`/purchase-orders/${billed.id}`)
  await page.getByRole("button", { name: "Batalkan PO" }).click()
  const cancel = page.getByRole("dialog", { name: /^Batalkan/ })
  await cancel.getByLabel(/^Alasan/).fill("Klien batal")
  await cancel.getByLabel(/^Berita Acara/).setInputFiles(letter)
  await expect(cancel.getByLabel(/^Berita Acara/)).toHaveAccessibleDescription(/tidak didukung/)
  await cancel.getByRole("button", { name: "Batalkan PO" }).click()
  await expect(cancel.getByLabel(/^Berita Acara/)).toBeFocused()

  await page.goto(`/invoices/${billed.id}`)
  await page.getByRole("button", { name: "Catat Pembayaran" }).click()
  const pay = page.getByRole("dialog", { name: "Catat Pembayaran" })
  await pay.getByLabel("Bukti Pembayaran").setInputFiles(letter)
  await pay.getByLabel("Keterangan").fill("DP")
  await pay.getByRole("button", { name: "Simpan" }).click()
  await expect(pay.getByRole("alert")).toHaveText(/^Format bukti pembayaran tidak didukung/)
  await expect(pay.getByLabel("Keterangan")).toHaveValue("DP")
  await pay.getByRole("button", { name: "Batal", exact: true }).click()

  await page.getByLabel("Pilih lampiran invoice").setInputFiles(letter)
  await expect(
    page.getByRole("alert").filter({ hasText: "Format lampiran invoice tidak didukung" }),
  ).toBeVisible()
  expect(uploads).toEqual([])
})

test("a PO file lost on the way up is sent again from the same dialog", async ({ page, seed }) => {
  const client = await seed.client()
  const lines = [{ item: await seed.item(), qty: 1, price: 30_000 }]
  const q = await seed.quotation({ client, lines })
  await seed.accept(q.id, { poNumber: null })
  let puts = 0
  await page.route("**/api/v1/storage/**", (route) => {
    if (route.request().method() !== "PUT" || ++puts > 1) return route.fallback()
    return route.abort("connectionreset")
  })

  await page.goto(`/purchase-orders/${q.id}`)
  await page.getByRole("button", { name: "Unggah Berkas" }).click()
  const modal = page.getByRole("dialog", { name: /Unggah Berkas PO/ })
  const poNumber = `${seed.prefix}-PUTUS`
  await modal.getByLabel("Nomor PO").fill(poNumber)
  await modal.locator('input[type="file"]').setInputFiles(pdfFile("po-klien.pdf"))
  const upload = modal.getByRole("button", { name: "Unggah", exact: true })
  await upload.click()
  await expect(page.getByRole("alert").filter({ hasText: /Gagal|Koneksi/ })).toBeVisible()
  await expect(modal.getByText("po-klien.pdf")).toBeVisible()
  expect((await seed.poByQuotation(q.id)).status).toBe("PENDING")

  // The number is saved already, only the file goes.
  await upload.click()
  await expect(modal).toBeHidden()
  const po = await seed.poByQuotation(q.id)
  expect([po.status, po.poNumber]).toEqual(["UPLOADED", poNumber])
  await expect(page.getByRole("heading", { name: `Purchase Order ${poNumber}` })).toBeVisible()
})
