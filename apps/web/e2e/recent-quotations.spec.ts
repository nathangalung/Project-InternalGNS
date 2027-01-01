import type { Page } from "@playwright/test"
import { rupiah } from "./support/sales"
import { expect, test } from "./support/seed"

// Sent quotations show, drafts never.

function section(page: Page) {
  return page.getByRole("region", { name: "Quotation Terakhir" })
}

test("a sent quotation shows on its product, vendor and client pages", async ({ page, seed }) => {
  const client = await seed.client()
  const vendor = await seed.vendor()
  const item = await seed.item({ vendor, cost: 100_000 })
  const draft = await seed.quotation({ client, lines: [{ item, qty: 1, price: 120_000 }] })
  const created = await seed.quotation({ client, lines: [{ item, qty: 3, price: 150_000 }] })
  await seed.send(created.id)
  const sent = await seed.getQuotation(created.id)

  // Product shows buyer, vendor and price.
  await page.goto(`/products/${item.id}`)
  const product = section(page)
  const productRow = product.getByRole("row", { name: new RegExp(sent.quotationNo) })
  await expect(productRow).toContainText(client.name)
  await expect(productRow).toContainText(vendor.name)
  await expect(productRow).toContainText("100.000")
  await expect(productRow).toContainText("150.000")
  await expect(productRow).toContainText("Dikirim")
  if (sent.contactName) await expect(productRow).toContainText(sent.contactName)
  await expect(product.getByRole("row")).toHaveCount(2)
  if (draft.quotationNo) await expect(product).not.toContainText(draft.quotationNo)

  // Vendor: which product went to which client.
  await productRow.getByRole("link", { name: vendor.name }).click()
  await expect(page).toHaveURL(new RegExp(`/vendors/${vendor.id}$`))
  const vendorRow = section(page).getByRole("row", { name: new RegExp(sent.quotationNo) })
  await expect(vendorRow).toContainText(client.name)
  await expect(vendorRow).toContainText(`IMPA ${item.impaCode}`)

  // Client shows total and product count.
  await vendorRow.getByRole("link", { name: client.name }).click()
  await expect(page).toHaveURL(new RegExp(`/clients/${client.id}$`))
  const clientRow = section(page).getByRole("row", { name: new RegExp(sent.quotationNo) })
  await expect(clientRow.getByRole("cell", { name: "1", exact: true })).toBeVisible()
  await expect(clientRow).toContainText(rupiah(Number(sent.grandTotal)))
  await expect(clientRow).toContainText("Dikirim")

  // Every quotation number opens the quotation.
  await clientRow.getByRole("link", { name: sent.quotationNo }).click()
  await expect(page).toHaveURL(new RegExp(`/quotations/${sent.id}$`))
})

// Cached list follows status changes.
test("accepting a quotation updates the product's list in place", async ({ page, seed }) => {
  const client = await seed.client()
  const vendor = await seed.vendor()
  const item = await seed.item({ vendor, cost: 100_000 })
  const created = await seed.quotation({
    client,
    lines: [{ item, qty: 1, price: 150_000, cost: 100_000 }],
  })
  await seed.send(created.id)
  const sent = await seed.getQuotation(created.id)

  await page.goto(`/products/${item.id}`)
  const row = section(page).getByRole("row", { name: new RegExp(sent.quotationNo) })
  await expect(row).toContainText("Dikirim")

  await row.getByRole("link", { name: sent.quotationNo }).click()
  await page.getByRole("button", { name: "Status Dikirim, ubah status" }).click()
  await page.getByRole("menu").getByRole("menuitem", { name: "Disetujui" }).click()
  await page
    .getByRole("dialog", { name: "Ubah Status ke Disetujui" })
    .getByRole("button", { name: "Setujui" })
    .click()
  await expect(page.getByRole("button", { name: "Status Disetujui", exact: true })).toBeVisible()

  // In-app back, no reload.
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`/products/${item.id}$`))
  await expect(row).toContainText("Disetujui")
})

test("a product never quoted says so", async ({ page, seed }) => {
  const item = await seed.item()
  await page.goto(`/products/${item.id}`)
  await expect(section(page)).toContainText("Belum ada quotation untuk produk ini.")
})

test.describe("as finance input", () => {
  test.use({ session: "finance_input" })

  // Finance input sees numbers as text.
  test("finance input sees a client's quotations without quotation links", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const item = await seed.item()
    const created = await seed.quotation({ client, lines: [{ item, qty: 1, price: 50_000 }] })
    await seed.send(created.id)
    const sent = await seed.getQuotation(created.id)

    await page.goto(`/clients/${client.id}`)
    const row = section(page).getByRole("row", { name: new RegExp(sent.quotationNo) })
    await expect(row).toBeVisible()
    await expect(row.getByRole("link", { name: sent.quotationNo })).toHaveCount(0)
  })
})
