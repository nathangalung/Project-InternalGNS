import type { ItemRow, ItemVendorRow } from "../src/types/generated"
import { api, type SalesSeed } from "./support/sales"
import { expect, test } from "./support/seed"

async function unitNamed(code: string): Promise<number | undefined> {
  const units = await api<{ id: number; code: string }[]>("GET", "/units")
  return units.find((u) => u.code === code)?.id
}

// Uncoded BOX product at 32500.
async function boxProduct(seed: SalesSeed) {
  const vendor = await seed.vendor()
  const unitId = await unitNamed("BOX")
  const name = seed.unknownName("baut")
  const { id } = await api<{ id: number }>("POST", "/items", { name, defaultUnitId: unitId })
  seed.track("item", id)
  await api("POST", `/items/${id}/vendors`, { vendorId: vendor.id, costPrice: "32500" })
  return { id, name, vendor, unitId }
}

const productLine = async (seed: SalesSeed, quotationId: number) =>
  (await seed.getQuotation(quotationId)).items.find((l) => l.itemType === "product")

const costs = async (itemId: number) =>
  (await api<ItemVendorRow[]>("GET", `/items/${itemId}/vendors`)).map((v) => Number(v.costPrice))

test("another unit saves as its own product and a BOX price only warns", async ({ page, seed }) => {
  const client = await seed.client()
  const box = await boxProduct(seed)
  const { id: quotationId } = await api<{ id: number }>("POST", "/quotations", {
    companyClientId: client.id,
    contactId: client.contactId,
    paymentTerms: "30 days",
    validityDays: 30,
    discountPct: "0",
    items: [
      {
        requestedName: box.name,
        offeredItemId: box.id,
        vendorId: box.vendor.id,
        qty: "2",
        unitId: box.unitId,
        costPrice: "32500",
        sellingPrice: "40000",
      },
    ],
  })
  seed.track("quotation", quotationId)
  const before = await productLine(seed, quotationId)
  expect(before?.offeredItemId).toBe(box.id)

  await page.goto(`/quotations/${quotationId}/edit?step=2&line=${before?.id}`)
  const product = page.getByRole("dialog", { name: "Ubah Produk Quotation" })
  const warning = product.getByRole("status").filter({ hasText: "Harga ini sama" })
  await expect(product.getByLabel("Harga Beli Satuan *")).toHaveValue("32.500")
  await expect(warning).toHaveCount(0)
  await product.getByRole("combobox", { name: "Satuan *" }).click()
  await page.getByRole("option", { name: /^PCS/ }).click()
  await expect(warning).toHaveText(
    "Harga ini sama dengan harga per BOX. Pastikan ini harga per PCS.",
  )
  // Typed prices stay as typed.
  await expect(product.getByLabel("Harga Beli Satuan *")).toHaveValue("32.500")
  await product.getByLabel("Harga Beli Satuan *").fill("3000")
  await expect(warning).toHaveCount(0)
  await product.getByRole("button", { name: "Simpan Perubahan" }).click()
  const confirm = page.getByRole("dialog", { name: "Konfirmasi Perubahan Harga" })
  await confirm.getByRole("button", { name: "Ya, Ubah" }).click()
  await expect(product).toBeHidden()

  await expect
    .poll(async () => (await productLine(seed, quotationId))?.offeredItemId)
    .not.toBe(box.id)
  const pieceId = (await productLine(seed, quotationId))?.offeredItemId as number
  seed.track("item", pieceId)
  const piece = await api<ItemRow>("GET", `/items/${pieceId}`)
  expect([piece.name, piece.defaultUnitId]).toEqual([box.name, await unitNamed("PCS")])
  expect(await costs(pieceId)).toEqual([3000])
  expect(await costs(box.id)).toEqual([32500])
})
