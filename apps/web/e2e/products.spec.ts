import { api, deactivate, uniqueImpa } from "./support/sales"
import { expect, test } from "./support/seed"

// Produk & Jasa flows.

type ItemVendor = {
  vendorId: number
  costPrice?: string
  vendorSku?: string
  productUrl?: string
}

test("the add product form adds an item the catalog search finds", async ({ page, seed }) => {
  const name = seed.name("Produk Baru")
  const impa = await uniqueImpa()
  await page.goto("/products")
  await page.getByRole("button", { name: "Tambah Produk" }).click()
  const modal = page.getByRole("dialog", { name: "Tambah Produk Baru" })
  const add = modal.getByRole("button", { name: "Tambahkan" })
  await expect(add).toBeDisabled()
  await modal.getByLabel("Nama Produk *").fill(name)
  await modal.getByLabel("Kode IMPA").fill(impa)
  await modal.getByLabel("Satuan Default").fill("PCS")
  await page.getByRole("option", { name: /^PCS/ }).first().click()
  await modal.getByLabel("Jenis Produk").selectOption("delivery")
  await add.click()
  await expect(modal).toBeHidden()
  const id = await seed.adopt("item", name)
  expect((await api<{ kind: string }>("GET", `/items/${id}`)).kind).toBe("delivery")

  await page.getByPlaceholder("Cari kode IMPA atau nama produk...").fill(name)
  const row = page.getByRole("row", { name: new RegExp(name) })
  await expect(row).toContainText(impa)
  await expect(row).toContainText("PCS")
  await expect(row).toContainText("Aktif")
  await expect(row.getByRole("link", { name, exact: true })).toHaveAttribute(
    "href",
    `/products/${id}`,
  )
})

test("the add vendor dialog searches the server for active vendors and links the picked vendor", async ({
  page,
  seed,
}) => {
  const item = await seed.item()
  const active = await seed.vendor({ label: "Vendor Aktif" })
  const inactive = await seed.vendor({ label: "Vendor Nonaktif" })
  await deactivate("vendor", inactive.id)

  await page.goto(`/products/${item.id}`)
  await page.getByRole("button", { name: "Tambah Vendor" }).click()
  const modal = page.getByRole("dialog", { name: "Tambah Vendor Terkait" })
  const add = modal.getByRole("button", { name: "Tambahkan" })
  // Picker searches the server.
  const searched = page.waitForResponse(
    (r) => r.url().includes("/vendors?") && r.url().includes(`q=${seed.prefix}`),
  )
  await modal.getByLabel("Nama Vendor *").fill(seed.prefix)
  const response = await searched
  expect(new URL(response.url()).searchParams.get("isActive")).toBe("true")
  // An inactive vendor is never offered.
  await expect(page.getByRole("option", { name: new RegExp(active.name) })).toBeVisible()
  await expect(page.getByRole("option", { name: new RegExp(inactive.name) })).toHaveCount(0)
  await page.getByRole("option", { name: new RegExp(active.name) }).click()
  await expect(add).toBeDisabled()
  await modal.getByLabel("Harga Beli *").fill("125000")
  await add.click()
  await expect(modal).toBeHidden()

  const vendors = page
    .getByRole("heading", { name: "Daftar Vendor Terkait" })
    .locator("xpath=../..")
  const row = vendors.getByRole("row", { name: new RegExp(active.name) })
  await expect(row).toContainText("Rp125.000")
  await expect(row.getByRole("link", { name: active.name })).toHaveAttribute(
    "href",
    `/vendors/${active.id}`,
  )
  const linked = await api<ItemVendor[]>("GET", `/items/${item.id}/vendors`)
  expect(linked).toEqual([expect.objectContaining({ vendorId: active.id, costPrice: "125000.00" })])
})

// Relinking only reprices.
test("picking a linked vendor again keeps its SKU and product URL", async ({ page, seed }) => {
  const item = await seed.item()
  const vendor = await seed.vendor()
  const url = "https://toko.example/relink"
  await api("POST", `/items/${item.id}/vendors`, {
    vendorId: vendor.id,
    vendorSku: "SKU-RELINK",
    costPrice: "100000",
    productUrl: url,
  })

  await page.goto(`/products/${item.id}`)
  await page.getByRole("button", { name: "Tambah Vendor" }).click()
  const modal = page.getByRole("dialog", { name: "Tambah Vendor Terkait" })
  await modal.getByLabel("Nama Vendor *").fill(vendor.name)
  await page.getByRole("option", { name: new RegExp(vendor.name) }).click()
  await modal.getByLabel("Harga Beli *").fill("150000")
  await modal.getByRole("button", { name: "Tambahkan" }).click()
  await expect(modal).toBeHidden()

  const linked = await api<ItemVendor[]>("GET", `/items/${item.id}/vendors`)
  expect(linked).toEqual([
    expect.objectContaining({
      vendorId: vendor.id,
      costPrice: "150000.00",
      vendorSku: "SKU-RELINK",
      productUrl: url,
    }),
  ])
})

test("renaming a product, turning it off and making it a service saves every change", async ({
  page,
  seed,
}) => {
  const item = await seed.item()
  const renamed = seed.name("Produk Ganti Nama")
  await page.goto(`/products/${item.id}`)
  const save = page.getByRole("button", { name: "Simpan Perubahan" })
  await expect(save).toBeDisabled()
  await page.getByLabel("Nama Produk *").fill(renamed)
  await page.getByRole("switch", { name: "Status Produk" }).click()
  await page.getByLabel("Jenis Produk").selectOption("service")
  await save.click()
  await expect
    .poll(async () => {
      const it = await api<{ name: string; isActive: boolean; kind: string }>(
        "GET",
        `/items/${item.id}`,
      )
      return [it.name, it.isActive, it.kind]
    })
    .toEqual([renamed, false, "service"])
})

// A single message, on Kode IMPA.
test("a taken IMPA code is reported once, on its field", async ({ page, seed }) => {
  const taken = await seed.item()
  const item = await seed.item()
  await page.goto(`/products/${item.id}`)
  const impa = page.getByLabel("Kode IMPA")
  await impa.fill(taken.impaCode)
  await page.getByRole("button", { name: "Simpan Perubahan" }).click()

  await expect(impa).toHaveAttribute("aria-invalid", "true")
  await expect(page.getByText(`Kode IMPA ini sudah dipakai “${taken.name}”.`)).toHaveCount(1)
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0)
  // The holder is a click away.
  await page.getByRole("link", { name: `“${taken.name}”` }).click()
  // The refused code is still unsaved.
  const leave = page.getByRole("dialog", { name: "Tinggalkan Halaman Ini?" })
  await leave.getByRole("button", { name: "Tinggalkan", exact: true }).click()
  await expect(page).toHaveURL(`/products/${taken.id}`)
  await expect(page.getByRole("heading", { name: taken.name, level: 1 })).toBeVisible()
})

test("the add product form shows a taken IMPA code on its field", async ({ page, seed }) => {
  const taken = await seed.item()
  await page.goto("/products")
  await page.getByRole("button", { name: "Tambah Produk" }).click()
  const modal = page.getByRole("dialog", { name: "Tambah Produk Baru" })
  await modal.getByLabel("Nama Produk *").fill(seed.name("Produk Kembar"))
  const impa = modal.getByLabel("Kode IMPA")
  await impa.fill(taken.impaCode)
  await modal.getByRole("button", { name: "Tambahkan" }).click()

  await expect(impa).toHaveAttribute("aria-invalid", "true")
  await expect(modal.getByText(`Kode IMPA ini sudah dipakai “${taken.name}”.`)).toHaveCount(1)
  await expect(modal.getByRole("link", { name: `“${taken.name}”` })).toHaveAttribute(
    "href",
    `/products/${taken.id}`,
  )
  // Picking belongs to document lines only.
  await expect(modal.getByRole("button", { name: "Pakai Produk Ini" })).toHaveCount(0)
  await expect(modal.getByRole("alert")).toHaveCount(0)
  await modal.getByRole("button", { name: "Batal" }).click()
  await expect(modal).toBeHidden()
})

test.describe("as finance", () => {
  test.use({ session: "finance" })

  test("finance reads the catalog but cannot change it", async ({ page, seed }) => {
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor })
    await page.goto("/products")
    await expect(page.getByRole("heading", { name: "Produk & Jasa" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Tambah Produk" })).toHaveCount(0)
    await page.goto(`/products/${item.id}`)
    await expect(page.getByRole("heading", { name: item.name, level: 1 })).toBeVisible()
    await expect(page.getByLabel(/Nama Produk/)).not.toBeEditable()
    await expect(page.getByRole("button", { name: "Tambah Vendor" })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Simpan Perubahan" })).toHaveCount(0)
    await expect(page.getByRole("link", { name: vendor.name })).toHaveAttribute(
      "href",
      `/vendors/${vendor.id}`,
    )
  })
})

// Nonaktif search finds deactivated products.
test("a deactivated product is found by name under the inactive filter", async ({ page, seed }) => {
  const kept = await seed.item({ label: "Produk Aktif" })
  const dropped = await seed.item({ label: "Produk Nonaktif" })
  await deactivate("item", dropped.id)

  await page.goto("/products")
  await page.getByRole("button", { name: "Filter", exact: true }).click()
  const filter = page.getByRole("dialog", { name: "Filter Produk" })
  await filter.getByRole("button", { name: "Nonaktif" }).click()
  await filter.getByRole("button", { name: "Terapkan" }).click()
  await page.getByPlaceholder("Cari kode IMPA atau nama produk...").fill(dropped.name)
  const row = page.getByRole("row", { name: new RegExp(dropped.name) })
  // Badge only shows on search hits.
  await expect(row).toContainText("Cocok")
  await expect(row).toContainText("Nonaktif")
  await expect(page.getByRole("link", { name: kept.name, exact: true })).toHaveCount(0)
})

test("the unit filter narrows the catalog, and a search keeps it", async ({ page, seed }) => {
  const box = await seed.item({ unit: "BOX" })
  const piece = await seed.item()
  const link = (name: string) => page.getByRole("link", { name, exact: true })

  await page.goto("/products")
  await page.getByRole("button", { name: "Filter", exact: true }).click()
  const filter = page.getByRole("dialog", { name: "Filter Produk" })
  await filter.getByRole("combobox", { name: "Satuan" }).fill("BOX")
  await page.getByRole("option", { name: /^BOX/ }).first().click()
  await filter.getByRole("button", { name: "Terapkan" }).click()
  await expect(link(box.name)).toBeVisible()
  await expect(link(piece.name)).toHaveCount(0)

  // Both names match this search.
  await page.getByPlaceholder("Cari kode IMPA atau nama produk...").fill(seed.prefix)
  await expect(page.getByRole("row", { name: new RegExp(box.name) })).toContainText("Cocok")
  await expect(link(piece.name)).toHaveCount(0)
  await page.getByRole("button", { name: /^Hapus filter Satuan/i }).click()
  await expect(link(piece.name)).toBeVisible()
})
