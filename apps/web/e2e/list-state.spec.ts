import type { Page } from "@playwright/test"
import { openMenu, savedTokens } from "./fixtures"
import { expect, test } from "./support/purchasing"
import { deactivate, type SalesSeed } from "./support/sales"
import { createUser, setUser } from "./support/users"

// List state lives in the URL.

const SEARCH = "Cari nomor quotation atau klien..."

// Draf filter leaves 12, on 3 pages.
async function seedQuotations(seed: SalesSeed) {
  const client = await seed.client()
  const item = await seed.item()
  const lines = [{ item, qty: 1, price: 30_000 }]
  for (let i = 0; i < 12; i++) await seed.quotation({ client, lines })
  const dropped = await seed.quotation({ client, lines })
  await seed.setQuotationStatus(dropped.id, "cancelled", "Klien tidak jadi memesan")
  return client
}

function rows(page: Page, clientName: string) {
  return page.getByRole("row", { name: new RegExp(clientName) })
}

const main = (page: Page) => page.locator("main")
const scrollTop = (page: Page) => main(page).evaluate((el) => el.scrollTop)

// Search, Draf, 5 a page, page 2.
async function narrowList(page: Page, seed: SalesSeed, clientName: string) {
  await page.goto("/quotations")
  await page.getByPlaceholder(SEARCH).fill(seed.prefix)
  await expect(rows(page, clientName)).toHaveCount(10)

  await page.getByRole("button", { name: "Filter", exact: true }).click()
  const filter = page.getByRole("dialog", { name: "Filter Quotation" })
  await filter
    .getByRole("group", { name: "Status Quotation" })
    .getByRole("button", { name: "Draf" })
    .click()
  await filter.getByRole("button", { name: "Terapkan" }).click()

  await page.getByRole("button", { name: /^\d+ Baris$/ }).click()
  await page.getByRole("menuitemradio", { name: "5 Baris", exact: true }).click()
  await page.getByRole("button", { name: "2", exact: true }).click()
  await expect(page.getByText("Menampilkan 6-10 dari 12 Quotation")).toBeVisible()
}

// The list as narrowList left it.
async function expectNarrowed(page: Page, seed: SalesSeed, clientName: string) {
  await expect(page).toHaveURL(/\/quotations\?/)
  const search = new URL(page.url()).searchParams
  expect(search.get("q")).toBe(seed.prefix)
  expect(search.get("status")).toBe("draft")
  expect(search.get("per")).toBe("5")
  expect(search.get("page")).toBe("2")
  await expect(page.getByPlaceholder(SEARCH)).toHaveValue(seed.prefix)
  await expect(page.getByRole("button", { name: "Hapus filter Status: Draf" })).toBeVisible()
  await expect(page.getByRole("button", { name: "2", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  )
  await expect(rows(page, clientName)).toHaveCount(5)
  await expect(page.getByText("Menampilkan 6-10 dari 12 Quotation")).toBeVisible()
}

// Scroll main down and open a row.
async function scrollAndOpen(page: Page, clientName: string): Promise<number> {
  await main(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
  const top = await scrollTop(page)
  expect(top).toBeGreaterThan(0)
  await rows(page, clientName)
    .last()
    .getByRole("button", { name: /^Lihat / })
    .click()
  await expect(page).toHaveURL(/\/quotations\/\d+$/)
  // A new page starts at the top.
  await expect.poll(() => scrollTop(page)).toBe(0)
  return top
}

test.describe("list state", () => {
  // Short enough that 5 rows scroll main.
  test.use({ viewport: { width: 1280, height: 520 } })

  // Quotation uses its crumb, product Kembali.
  test("the back link returns to the same filters, search, page and scroll", async ({
    page,
    seed,
  }) => {
    for (let i = 0; i < 12; i++) await seed.item()
    const search = page.getByPlaceholder("Cari kode IMPA atau nama produk...")
    const shown = page.getByText(/^Menampilkan \d+-\d+ dari \d+ Produk$/)

    await page.goto("/products")
    await page.getByRole("button", { name: "Filter", exact: true }).click()
    const filter = page.getByRole("dialog", { name: "Filter Produk" })
    await filter.getByRole("button", { name: "Aktif", exact: true }).click()
    await filter.getByRole("button", { name: "Terapkan" }).click()
    await search.fill(seed.prefix)
    await expect(page.getByRole("row", { name: /Cocok|Mirip|Mungkin/ }).first()).toBeVisible()
    await page.getByRole("button", { name: /^\d+ Baris$/ }).click()
    await page.getByRole("menuitemradio", { name: "5 Baris", exact: true }).click()
    await page.getByRole("button", { name: "2", exact: true }).click()
    await expect(shown).toHaveText(/^Menampilkan 6-10 /)
    const shownText = await shown.textContent()

    await main(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
    const top = await scrollTop(page)
    expect(top).toBeGreaterThan(0)
    await page
      .getByRole("button", { name: /^Lihat detail / })
      .last()
      .click()
    await expect(page).toHaveURL(/\/products\/\d+$/)
    await expect.poll(() => scrollTop(page)).toBe(0)

    await page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "Produk & Jasa" })
      .click()
    await expect(page).toHaveURL(/\/products\?/)
    const params = new URL(page.url()).searchParams
    expect(Object.fromEntries(params)).toEqual({
      status: "active",
      q: seed.prefix,
      page: "2",
      per: "5",
    })
    await expect(search).toHaveValue(seed.prefix)
    await expect(page.getByRole("button", { name: "Hapus filter Status: Aktif" })).toBeVisible()
    await expect(page.getByRole("button", { name: "2", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    )
    await expect(shown).toHaveText(shownText ?? "")
    await expect.poll(() => scrollTop(page)).toBe(top)
  })

  test("a crumb and the back button restore the list the same way", async ({ page, seed }) => {
    const client = await seedQuotations(seed)
    await narrowList(page, seed, client.name)
    const top = await scrollAndOpen(page, client.name)

    await page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "Daftar Quotation" })
      .click()
    await expectNarrowed(page, seed, client.name)
    await expect.poll(() => scrollTop(page)).toBe(top)

    await scrollAndOpen(page, client.name)
    await page.goBack()
    await expectNarrowed(page, seed, client.name)
    await expect.poll(() => scrollTop(page)).toBe(top)
  })

  test("a reload keeps the list state", async ({ page, seed }) => {
    const client = await seedQuotations(seed)
    await narrowList(page, seed, client.name)
    await page.reload()
    await expectNarrowed(page, seed, client.name)
  })

  test("typing replaces the history entry instead of adding an entry per key", async ({
    page,
    seed,
  }) => {
    const client = await seedQuotations(seed)
    await page.goto("/")
    await openMenu(page, "Quotations")
    await page.getByPlaceholder(SEARCH).pressSequentially(seed.prefix, { delay: 20 })
    await expect(rows(page, client.name)).toHaveCount(10)
    await page.getByRole("button", { name: "2", exact: true }).click()
    await expect(page).toHaveURL(/page=2/)

    await page.goBack()
    await expect(page).toHaveURL(/\/dashboard\/operations$/)
  })

  test("a row opened right after typing carries no list params", async ({ page, seed }) => {
    const client = await seedQuotations(seed)
    await page.goto("/quotations")
    await page.getByPlaceholder(SEARCH).fill(seed.prefix)
    await expect(rows(page, client.name)).toHaveCount(10)

    // Search write still pending when row opens.
    await page.getByPlaceholder(SEARCH).fill(`${seed.prefix} `)
    await rows(page, client.name)
      .first()
      .getByRole("button", { name: /^Lihat / })
      .click()
    await expect(page).toHaveURL(/\/quotations\/\d+$/)
    await page.waitForTimeout(500)
    await expect(page).toHaveURL(/\/quotations\/\d+$/)
  })

  test("the menu opens a list in its default state", async ({ page, seed }) => {
    const client = await seedQuotations(seed)
    await narrowList(page, seed, client.name)

    await page
      .getByRole("navigation")
      .getByRole("link", { name: "Quotations", exact: true })
      .click()
    await expect(page).toHaveURL(/\/quotations$/)
    await expect(page.getByPlaceholder(SEARCH)).toHaveValue("")
    await expect(page.getByRole("button", { name: /^Hapus filter/ })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "1", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    )
  })

  test("a malformed URL reads as the default list, without an error page", async ({ page }) => {
    await page.goto(
      "/quotations?page=abc&per=7&status=hilang&preset=besok&from=kemarin&min=x&sort=klien&q=%7B%7D",
    )
    await expect(page.getByRole("heading", { name: "Daftar Quotation" })).toBeVisible()
    await expect(page.getByPlaceholder(SEARCH)).toHaveValue("")
    await expect(page.getByRole("button", { name: /^Hapus filter/ })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "1", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    )
    await expect(page.getByText(/Terjadi kesalahan/)).toHaveCount(0)
  })

  test("a period search and its chip come back from the URL", async ({ page }) => {
    await page.goto("/purchase-orders?q=10%2F2026&status=PENDING")
    await expect(page.getByPlaceholder("Cari nomor PO atau klien...")).toHaveValue("10/2026")
    await expect(page.getByRole("button", { name: 'Hapus filter Cari: "10/2026"' })).toBeVisible()
    await expect(page.getByRole("button", { name: "Hapus filter Status: Pending" })).toBeVisible()

    await page.getByRole("button", { name: "Hapus filter Status: Pending" }).click()
    await expect(page).toHaveURL(/\/purchase-orders\?q=10%2F2026$/)
  })
})

// Rows that carry the test's own names.
const own = (page: Page, text: string) =>
  page.locator("tbody").getByRole("row").filter({ hasText: text })

async function openFilter(page: Page, title: string) {
  await page.getByRole("button", { name: "Filter", exact: true }).click()
  return page.getByRole("dialog", { name: title })
}

test.describe("list filters", () => {
  test("users narrow by role and status", async ({ page, seed }) => {
    const admin = savedTokens("superadmin").token
    const email = (kind: string) => `e2e.${seed.prefix}.${kind}`
    const active = await createUser(admin, "finance", email("aktif"))
    const retired = await createUser(admin, "finance", email("nonaktif"))
    const other = await createUser(admin, "operational", email("operasional"))
    await setUser(admin, retired, { isActive: false })

    await page.goto("/users")
    await page.getByRole("textbox", { name: /^Cari nama atau email/ }).fill(seed.prefix)
    await expect(own(page, seed.prefix)).toHaveCount(3)
    const filter = await openFilter(page, "Filter Pengguna")
    const role = filter.getByRole("group", { name: "Peran" })
    await role.getByRole("button", { name: "Kepala Keuangan" }).click()
    await filter
      .getByRole("group", { name: "Status" })
      .getByRole("button", { name: "Aktif", exact: true })
      .click()
    await filter.getByRole("button", { name: "Terapkan" }).click()
    await expect(own(page, seed.prefix)).toHaveCount(1)
    await expect(own(page, active.name)).toHaveCount(1)

    await page.getByRole("button", { name: "Hapus filter Status: Aktif" }).click()
    await expect(own(page, seed.prefix)).toHaveCount(2)
    await page.getByRole("button", { name: "Hapus filter Peran: Kepala Keuangan" }).click()
    await expect(own(page, seed.prefix)).toHaveCount(3)
    for (const u of [active, other]) await setUser(admin, u, { isActive: false })
  })

  test("vendors narrow by address and status and sort by products", async ({ page, seed }) => {
    const [none, one, two] = [await seed.vendor(), await seed.vendor(), await seed.vendor()]
    const away = await seed.vendor({ complete: false })
    for (const vendor of [one, two, two]) await seed.item({ vendor })
    await deactivate("vendor", none.id)

    await page.goto(`/vendors?q=${seed.prefix}`)
    await expect(own(page, seed.prefix)).toHaveCount(4)
    const filter = await openFilter(page, "Filter Vendor")
    await filter.getByLabel("Alamat").fill(" surabaya ")
    await filter.getByRole("button", { name: "Terapkan" }).click()
    await expect(own(page, seed.prefix)).toHaveCount(3)
    await expect(own(page, away.name)).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Hapus filter Alamat: surabaya" })).toBeVisible()

    // Sorts the narrowed rows, kept by a reload.
    const products = page.getByRole("columnheader", { name: "Jumlah Produk" })
    const names = (v: { name: string }[]) => v.map((x) => new RegExp(x.name))
    await products.getByRole("button").click()
    await expect(products).toHaveAttribute("aria-sort", "descending")
    await expect(own(page, seed.prefix)).toHaveText(names([two, one, none]))
    await products.getByRole("button").click()
    await expect(own(page, seed.prefix)).toHaveText(names([none, one, two]))
    await page.reload()
    await expect(products).toHaveAttribute("aria-sort", "ascending")
    await expect(own(page, seed.prefix)).toHaveText(names([none, one, two]))

    const again = await openFilter(page, "Filter Vendor")
    await expect(again.getByLabel("Alamat")).toHaveValue("surabaya")
    await again.getByRole("button", { name: "Nonaktif", exact: true }).click()
    await again.getByRole("button", { name: "Terapkan" }).click()
    await expect(own(page, seed.prefix)).toHaveText(names([none]))
    await page.getByRole("button", { name: "Hapus semua" }).click()
    await expect(page).toHaveURL(/\/vendors\?(?!.*(q|status|location)=)/)
  })

  test("purchases narrow by vendor, status and missing file", async ({ page, seed, buy }) => {
    const [vendor, other] = [await seed.vendor(), await seed.vendor()]
    const item = await seed.item()
    const lines = [{ item, qty: 2, price: 10_000 }]
    const ordered = await buy.purchase({ vendor, lines, receive: false })
    const received = await buy.purchase({ vendor, lines })
    const elsewhere = await buy.purchase({ vendor: other, lines, receive: false })

    await page.goto(`/purchases/receipts?q=${seed.prefix}`)
    for (const p of [ordered, received, elsewhere]) {
      await expect(own(page, p.purchaseNo)).toHaveCount(1)
    }
    const filter = await openFilter(page, "Filter Pembelian")
    const picker = filter.getByRole("combobox", { name: "Vendor" })
    await picker.fill(vendor.name)
    await page.keyboard.press("Escape")
    // Typed text alone filters nothing.
    await filter.getByRole("button", { name: "Terapkan" }).click()
    await expect(filter.getByRole("alert")).toHaveText("Pilih vendor dari daftar.")
    await expect(picker).toBeFocused()
    await picker.fill(vendor.name.slice(0, -1))
    await picker.fill(vendor.name)
    await page.getByRole("option", { name: vendor.name }).click()
    await filter.getByLabel("Dari Tanggal").fill("2026-12-31")
    await filter.getByLabel("Sampai Tanggal").fill("2026-12-01")
    await filter.getByRole("button", { name: "Terapkan" }).click()
    await expect(filter.getByRole("alert")).toBeVisible()
    await expect(filter.getByLabel("Sampai Tanggal")).toBeFocused()
    await filter.getByLabel("Dari Tanggal").fill("")
    await filter.getByLabel("Sampai Tanggal").fill("")
    await filter.getByRole("button", { name: "Terapkan" }).click()
    await expect(filter).toBeHidden()
    await expect(own(page, seed.prefix)).toHaveCount(2)
    await expect(
      page.getByRole("button", { name: `Hapus filter Vendor: ${vendor.name}` }),
    ).toBeVisible()

    const again = await openFilter(page, "Filter Pembelian")
    await expect(again.getByRole("combobox", { name: "Vendor" })).toHaveValue(vendor.name)
    await again.getByLabel("Hanya yang belum ada berkas nota").check()
    await again.getByRole("button", { name: "Terapkan" }).click()
    await expect(own(page, seed.prefix)).toHaveCount(1)
    await expect(own(page, ordered.purchaseNo)).toHaveCount(1)
    await page.getByRole("button", { name: "Hapus filter Belum Ada Berkas Nota" }).click()
    await expect(own(page, seed.prefix)).toHaveCount(2)
  })

  // A shared address may carry reversed bounds.
  for (const [path, title] of [
    ["/quotations?from=2026-12-31&to=2026-12-01", "Filter Quotation"],
    ["/quotations?min=900000&max=1000", "Filter Quotation"],
    ["/purchase-orders?from=2026-12-31&to=2026-12-01", "Filter Purchase Order"],
    ["/purchase-orders?min=900000&max=1000", "Filter Purchase Order"],
    ["/invoices?createdFrom=2026-12-31&createdTo=2026-12-01", "Filter Invoice"],
    ["/invoices?dueFrom=2026-12-31&dueTo=2026-12-01", "Filter Invoice"],
    ["/invoices?min=900000&max=1000", "Filter Invoice"],
    ["/cash-entries?from=2026-12-31&to=2026-12-01", "Filter Kas & Bank"],
  ]) {
    test(`${path} says why it cannot be applied`, async ({ page }) => {
      await page.goto(path)
      const filter = await openFilter(page, title)
      await expect(filter.getByRole("alert")).toBeVisible()
      await expect(filter.getByRole("button", { name: "Terapkan" })).toBeDisabled()
      await filter.getByRole("button", { name: "Hapus Filter" }).click()
      await expect(filter.getByRole("alert")).toHaveCount(0)
      await filter.getByRole("button", { name: "Terapkan" }).click()
      await expect(page).toHaveURL(new RegExp(`${path.split("?")[0]}$`))
    })
  }

  for (const [path, label] of [
    ["/quotations", "Draf"],
    ["/invoices", "Dikirim"],
  ]) {
    test(`a status card on ${path} filters its status and a second click clears it`, async ({
      page,
    }) => {
      await page.goto(`${path}?min=1000`)
      const card = page.getByRole("main").getByRole("button", { name: new RegExp(`^${label}`) })
      // The router quotes digits kept as text.
      const min = () => new URL(page.url()).searchParams.get("min")?.replaceAll('"', "")
      const chipName = new RegExp(`^Hapus filter Status: ${label}`)
      await card.first().click()
      await expect(card.first()).toHaveAttribute("aria-pressed", "true")
      await expect(page.getByRole("button", { name: chipName })).toBeVisible()
      expect(min()).toBe("1000")
      await card.first().click()
      await expect(card.first()).toHaveAttribute("aria-pressed", "false")
      await expect(page).not.toHaveURL(/status=/)
      expect(min()).toBe("1000")
    })
  }
})

// Default column first, its reverse is never cached.
const sortable: readonly { path: string; api: string; columns: Record<string, string> }[] = [
  {
    path: "/quotations",
    api: "/quotations",
    columns: {
      "Nomor Quotation": "quotationNo",
      "Nama Klien": "client",
      Tanggal: "createdAt",
      "Total Harga Beli": "totalCost",
      "Total Quotation": "grandTotal",
      Status: "status",
    },
  },
  {
    path: "/purchase-orders",
    api: "/purchase-orders",
    columns: {
      "Tanggal PO": "poDate",
      "Nomor PO": "poNumber",
      "Nomor Quotation": "quotationNo",
      "Nama Klien": "client",
      "Total PO": "total",
      Status: "status",
    },
  },
  {
    path: "/invoices",
    api: "/invoices",
    columns: {
      "Nomor Invoice": "invoiceNo",
      "Nama Klien": "client",
      "Tanggal Invoice": "invoiceDate",
      "Jatuh Tempo": "dueDate",
      "Total Tagihan": "total",
      Status: "status",
    },
  },
  {
    path: "/receivables",
    api: "/receivables",
    columns: {
      "Jatuh Tempo": "due",
      "No. Invoice": "no",
      Klien: "party",
      Tanggal: "date",
      Total: "total",
      Sisa: "amount",
      Status: "state",
    },
  },
  {
    path: "/payables",
    api: "/payables",
    columns: {
      "Jatuh Tempo": "due",
      "No. Pembelian": "no",
      Vendor: "party",
      Tanggal: "date",
      Total: "total",
      Sisa: "amount",
      Status: "state",
    },
  },
  {
    path: "/purchases",
    api: "/purchases/by-po",
    columns: {
      "Tanggal PO": "date",
      "No. PO": "no",
      Klien: "client",
      "Barang Lengkap": "done",
      Status: "status",
    },
  },
  {
    path: "/purchases/receipts",
    api: "/purchases",
    columns: {
      Tanggal: "date",
      "No. Pembelian": "no",
      Vendor: "vendor",
      "Perkiraan Tiba": "expected",
      "No. Nota": "receipt",
      Total: "total",
      Status: "status",
    },
  },
  {
    path: "/stock",
    api: "/stock",
    columns: {
      Produk: "name",
      Satuan: "unit",
      Jumlah: "qty",
      "Harga Rata-Rata": "avgCost",
      "Nilai Stok": "value",
      "Terakhir Berubah": "lastMoved",
    },
  },
  {
    path: "/cash-entries",
    api: "/cash-entries",
    columns: {
      Tanggal: "date",
      Jenis: "direction",
      Rekening: "account",
      Kategori: "category",
      Jumlah: "amount",
    },
  },
  {
    path: "/profit-report",
    api: "/profit/report",
    columns: {
      "Tanggal PO": "date",
      "No. PO": "no",
      Klien: "client",
      "Nilai Penjualan": "sales",
      "Biaya Terkini": "cost",
      "Laba Estimasi": "estimated",
      "Laba Terkini": "profit",
      Margin: "margin",
      "Status Laba": "status",
    },
  },
  {
    path: "/users",
    api: "/users",
    columns: {
      "Nama Pengguna": "name",
      Email: "email",
      Peran: "role",
      Status: "status",
      "Tanggal Pembuatan": "createdAt",
    },
  },
  {
    path: "/clients",
    api: "/clients",
    columns: {
      "Nama Klien": "name",
      Negara: "country",
      Status: "status",
      "Total Pembelian": "totalPurchase",
      "Jumlah Quotation": "quotationCount",
    },
  },
  {
    path: "/vendors",
    api: "/vendors",
    columns: {
      "Nama Vendor": "name",
      Alamat: "location",
      Status: "status",
      "Total Pembelian": "totalPurchase",
      "Jumlah Produk": "productCount",
    },
  },
  {
    path: "/vendors/1",
    api: "/vendors/1/items",
    columns: { "Nama Produk": "name", "Kode IMPA": "impaCode", "Harga Beli": "costPrice" },
  },
  {
    path: "/products",
    api: "/items",
    columns: { "Kode IMPA": "impaCode", "Nama Produk": "name", Satuan: "unit", Status: "status" },
  },
  {
    path: "/products?q=test",
    api: "/items/search",
    columns: { "Kode IMPA": "impaCode", "Nama Produk": "name", Satuan: "unit", Status: "status" },
  },
]

for (const { path, api, columns } of sortable) {
  test(`each sortable column of ${path} asks the server and flips`, async ({ page }) => {
    const isList = (url: string) => new URL(url).pathname === `/api/v1${api}`
    const loaded = page.waitForResponse((r) => isList(r.url()) && r.ok())
    await page.goto(path)
    await loaded
    for (const [label, key] of Object.entries(columns)) {
      const head = page.getByRole("columnheader", { name: label, exact: true })
      const asked = page.waitForRequest(
        (r) => isList(r.url()) && new URL(r.url()).searchParams.get("sortBy") === key,
      )
      await head.getByRole("button").click()
      const sent = new URL((await asked).url()).searchParams.get("sortDir")
      const first = sent === "desc" ? "descending" : "ascending"
      await expect(head).toHaveAttribute("aria-sort", first)
      await head.getByRole("button").click()
      await expect(head).toHaveAttribute(
        "aria-sort",
        first === "ascending" ? "descending" : "ascending",
      )
      await expect(page.locator("th[aria-sort]")).toHaveCount(1)
    }
  })
}

// Every row is loaded, the page sorts.
test("each column of Rekap Pajak sorts on the page", async ({ page }) => {
  await page.goto("/tax-recap")
  for (const [label, key] of Object.entries({
    Jenis: "kind",
    Tanggal: "date",
    "No. Dokumen": "no",
    "No. Dokumen Pajak": "taxNo",
    "Klien atau Vendor": "party",
    "Nilai Sebelum PPN": "base",
    Pajak: "amount",
  })) {
    const head = page.getByRole("columnheader", { name: label, exact: true })
    await head.getByRole("button").click()
    await expect(page).toHaveURL(new RegExp(`sort=${key}`))
    await expect(head).toHaveAttribute("aria-sort", /ascending|descending/)
  }
  await page.reload()
  await expect(page.getByRole("columnheader", { name: "Pajak", exact: true })).toHaveAttribute(
    "aria-sort",
    "descending",
  )
})
