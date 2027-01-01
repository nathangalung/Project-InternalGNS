import { randomInt } from "node:crypto"
import type { Browser, Locator, Page } from "@playwright/test"
import { savedTokens } from "./fixtures"
import { e2eUsers } from "./support/env"
import { api, expectNotInCatalog, type SalesSeed, type SeedClient } from "./support/sales"
import { expect, test } from "./support/seed"
import { holdRequests, signedInContext } from "./support/session"
import { type XlsxCell, xlsx } from "./support/xlsx"

// RFQ import and Sudah Dicek edges.

const HEAD = ["No", "Kode IMPA", "Nama", "Jumlah", "Satuan"]

function randomWord(): string {
  return Array.from({ length: 10 }, () => String.fromCharCode(65 + randomInt(26))).join("")
}

// Words nothing in the catalog holds.
function unknownText(words: number): string {
  return Array.from({ length: words }, randomWord).join(" ")
}

async function upload(page: Page, rows: XlsxCell[][]): Promise<void> {
  await page.locator('input[type="file"][accept=".csv,.xlsx"]').setInputFiles({
    name: "permintaan.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: xlsx({ rows: [HEAD, ...rows] }),
  })
}

// Wizard on step 2 for client.
async function wizardProducts(page: Page, seed: SalesSeed, client: SeedClient): Promise<void> {
  await page.goto("/quotations/add")
  await page.getByLabel("Cari klien").fill(seed.prefix)
  await page.getByRole("button", { name: new RegExp(client.name) }).click()
  await page.getByRole("button", { name: "Lanjut" }).click()
  await expect(page.getByRole("heading", { name: "Pilih Produk dan Harga" })).toBeVisible()
}

// Draft editor on step 2.
async function editorProducts(page: Page, id: number): Promise<void> {
  await page.goto(`/quotations/${id}/edit`)
  const next = page.getByRole("button", { name: "Lanjut" })
  await expect(next).toBeEnabled()
  await next.click()
  await expect(page.getByRole("heading", { name: "Pilih Produk dan Harga" })).toBeVisible()
}

const checkbox = (page: Page, line: number): Locator =>
  page.getByRole("checkbox", { name: `Sudah Dicek produk ${line}` })

// Stored Sudah Dicek per product line.
async function storedChecks(seed: SalesSeed, id: number): Promise<boolean[]> {
  return (await seed.getQuotation(id)).items
    .filter((l) => l.itemType === "product")
    .map((l) => l.isChecked)
}

async function openStatusMenu(page: Page, current: string): Promise<Locator> {
  await page.getByRole("button", { name: `Status ${current}, ubah status` }).click()
  return page.getByRole("menu")
}

// Tries Dikirim, returns the dialog.
async function trySend(page: Page): Promise<Locator> {
  const menu = await openStatusMenu(page, "Draf")
  await menu.getByRole("menuitem", { name: "Dikirim" }).click()
  const dialog = page.getByRole("dialog", { name: "Ubah Status ke Dikirim" })
  await dialog.getByRole("button", { name: "Simpan Status" }).click()
  return dialog
}

// No sideways scroll once transitions settle.
async function expectNoHorizontalScroll(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const main = document.querySelector("main")
        const doc = document.documentElement.scrollWidth - window.innerWidth
        return Math.max(0, doc, main ? main.scrollWidth - main.clientWidth : 0)
      }),
    )
    .toBe(0)
}

async function secondEditor(browser: Browser): Promise<{ page: Page; close: () => Promise<void> }> {
  const { email, password } = savedTokens("operational")
  if (!email || !password) throw new Error("setup saved no operational credentials")
  const { context, page } = await signedInContext(browser, { email, password })
  return { page, close: () => context.close() }
}

test.describe("RFQ import and line check in the wizard", () => {
  test("the same RFQ imported again keeps 4 separate unchecked lines", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item({ vendor: await seed.vendor(), cost: 50_000 })
    const fresh = seed.unknownName("ganda")
    const rows = [
      [1, item.impaCode, item.name, 2, "PCS"],
      [2, null, fresh, 1, "PCS"],
    ]
    await wizardProducts(page, seed, client)
    await upload(page, rows)
    await expect(page.getByText("Menampilkan 1-2 dari 2 produk")).toBeVisible()
    await upload(page, rows)
    await expect(page.getByText("Menampilkan 1-4 dari 4 produk")).toBeVisible()
    // Second banner counts only its own rows.
    await expect(
      page.getByText(/^Berhasil mengimpor 2 produk: 0 dari quotation sebelumnya, 1 cocok/),
    ).toBeVisible()
    await expectNotInCatalog(fresh)

    const main = page.locator("main")
    await expect(main.getByText("Belum dicek", { exact: true })).toHaveCount(4)
    // Each line toggles on its own.
    await checkbox(page, 3).check()
    await expect(checkbox(page, 1)).not.toBeChecked()
    await expect(checkbox(page, 3)).toBeChecked()
    await expect(main.getByText("Belum dicek", { exact: true })).toHaveCount(3)
    await expect(main.getByText(fresh, { exact: true })).toHaveCount(2)
  })

  test("a 160 row RFQ imports, pages and checks its last line", async ({ page, seed }) => {
    test.setTimeout(120_000)
    const client = await seed.client()
    const names = Array.from({ length: 160 }, () => seed.unknownName(randomWord().toLowerCase()))
    await wizardProducts(page, seed, client)
    const started = Date.now()
    await upload(
      page,
      names.map((n, i) => [i + 1, null, n, (i % 9) + 1, "PCS"]),
    )
    await expect(page.getByText(/^Berhasil mengimpor 160 produk:/)).toBeVisible({ timeout: 60_000 })
    // Budget for match plus render.
    expect(Date.now() - started).toBeLessThan(45_000)
    await expect(page.getByText("Menampilkan 1-5 dari 160 produk")).toBeVisible()
    await expect(page.getByText("160 belum ada di katalog", { exact: false })).toBeVisible()

    const main = page.locator("main")
    await main.getByRole("button", { name: "32", exact: true }).first().click()
    await expect(page.getByText("Menampilkan 156-160 dari 160 produk")).toBeVisible()
    await expect(main.getByText(names[159], { exact: true })).toBeVisible()
    const last = checkbox(page, 160)
    const t0 = Date.now()
    await last.check()
    await expect(last).toBeChecked()
    // Toggle stays snappy with 160 lines.
    expect(Date.now() - t0).toBeLessThan(2_000)
    await expect(main.getByText("Belum dicek", { exact: true })).toHaveCount(4)
    await main.getByRole("button", { name: "1", exact: true }).first().click()
    await expect(checkbox(page, 1)).not.toBeChecked()
  })

  test("unchecking a line brings the unchecked notice back on the summary", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const item = await seed.item({ vendor: await seed.vendor(), cost: 40_000 })
    await wizardProducts(page, seed, client)
    await upload(page, [[1, item.impaCode, item.name, 1, "PCS"]])
    const main = page.locator("main")
    const box = checkbox(page, 1)
    await box.check()
    await expect(main.getByText("Belum dicek", { exact: true })).toHaveCount(0)
    await box.uncheck()
    await expect(box).not.toBeChecked()
    await expect(main.getByText("Belum dicek", { exact: true })).toHaveCount(1)

    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByLabel("Waktu Pengiriman (Hari) *").fill("7")
    await page.getByRole("button", { name: "Lanjut" }).click()
    const notice = page.getByRole("status").filter({ hasText: "Ada 1 produk belum siap dikirim." })
    await expect(notice).toContainText("belum dicek")
  })

  test("a product picked by hand starts checked", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item({ vendor: await seed.vendor(), cost: 40_000 })
    await wizardProducts(page, seed, client)
    await page.getByRole("button", { name: "Tambah Produk", exact: true }).click()
    const product = page.getByRole("dialog", { name: "Tambah Produk ke Quotation" })
    await product.getByLabel("Nama Produk Request *").fill(item.name)
    await product.getByLabel("Nama Produk Offer *").fill(item.name)
    await page.getByRole("option", { name: item.name }).click()
    await product.getByLabel("Jumlah Produk *").fill("2")
    await product.getByLabel("Nama Vendor *").click()
    await page.getByRole("option").first().click()
    await product.getByLabel("Harga Jual Satuan *").fill("60000")
    await product.getByRole("button", { name: "Simpan Data" }).click()
    await expect(product).toBeHidden()
    await expect(checkbox(page, 1)).toBeChecked()
    await expect(page.locator("main").getByText("Belum dicek", { exact: true })).toHaveCount(0)
  })

  test("lines are checked with the keyboard alone", async ({ page, seed }) => {
    const client = await seed.client()
    const rows = [1, 2].map((n) => [n, null, seed.unknownName(`kunci ${n}`), 1, "PCS"])
    await wizardProducts(page, seed, client)
    await upload(page, rows)
    const box = checkbox(page, 1)
    // Start sequential focus at the card.
    await page.getByText("Produk 1", { exact: true }).click()
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab")
      if (await box.evaluate((el) => el === document.activeElement)) break
    }
    await expect(box).toBeFocused()
    expect(await box.evaluate((el) => el.matches(":focus-visible"))).toBe(true)
    await page.keyboard.press("Space")
    await expect(box).toBeChecked()
    await expect(box).toBeFocused()
    // The visible text names it too.
    await expect(box.locator("xpath=..")).toContainText("Sudah Dicek")
    await page.keyboard.press("Space")
    await expect(box).not.toBeChecked()
  })

  test("at 320px the product cards and the check switch fit the screen", async ({ page, seed }) => {
    const client = await seed.client()
    await wizardProducts(page, seed, client)
    await upload(page, [[1, null, seed.unknownName("sempit"), 1, "PCS"]])
    await page.setViewportSize({ width: 320, height: 720 })
    await expectNoHorizontalScroll(page)
    const box = checkbox(page, 1)
    await box.scrollIntoViewIfNeeded()
    await expect(box).toBeVisible()
    const rect = await box.boundingBox()
    expect(rect).not.toBeNull()
    if (rect) expect(rect.x + rect.width).toBeLessThanOrEqual(320)
    await box.check()
    await expect(box).toBeChecked()
    await expect(page.getByRole("button", { name: "Ubah produk 1" })).toBeInViewport()
  })

  test("picking an offer for an imported line keeps the raw request", async ({ page, seed }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 37_000, label: "Lamp Led Philip 13 Watt" })
    const raw = `${seed.unknownName("lampu")} 13W E27`
    await wizardProducts(page, seed, client)
    await upload(page, [[1, null, raw, 100, "PCS"]])
    await page.getByRole("button", { name: "Ubah produk 1" }).click()
    const product = page.getByRole("dialog", { name: "Ubah Produk Quotation" })
    await expect(product.getByLabel("Nama Produk Request *")).toHaveValue(raw)
    // Typing in the request lists nothing.
    await product.getByLabel("Nama Produk Request *").click()
    await expect(page.getByRole("option")).toHaveCount(0)
    await product.getByLabel("Nama Produk Offer *").fill(item.name)
    await page.getByRole("option", { name: item.name }).click()
    await product.getByRole("button", { name: "Simpan Perubahan" }).click()
    await expect(product).toBeHidden()
    const card = page.locator("main")
    await expect(card).toContainText(raw)
    await expect(card).toContainText(item.name)

    await page.getByRole("button", { name: "Ubah produk 1" }).click()
    await expect(product.getByLabel("Nama Produk Request *")).toHaveValue(raw)
    await expect(product.getByLabel("Nama Produk Offer *")).toHaveValue(item.name)
  })

  test("cancelling the create product dialog leaves the line unmatched", async ({ page, seed }) => {
    const client = await seed.client()
    const fresh = seed.unknownName("batal")
    await wizardProducts(page, seed, client)
    await upload(page, [[1, null, fresh, 1, "PCS"]])
    await page.getByRole("button", { name: "Ubah produk 1" }).click()
    const product = page.getByRole("dialog", { name: "Ubah Produk Quotation" })
    await expect(
      product.getByText("Produk request belum ada di katalog.", { exact: false }),
    ).toBeVisible()
    await product.getByRole("button", { name: "Buat Produk Baru" }).click()
    const create = page.getByRole("dialog", { name: "Tambah Produk Baru" })
    await expect(create.getByLabel("Nama Produk *")).toHaveValue(fresh)
    await create.getByRole("button", { name: "Batal" }).click()
    await expect(create).toBeHidden()
    // Back in the line, still offered nothing.
    await expect(product).toBeVisible()
    await expect(product.getByLabel("Nama Produk Offer *")).toHaveValue("")
    await expect(product.getByRole("button", { name: "Buat Produk Baru" })).toBeVisible()
    await product.getByRole("button", { name: "Batal" }).click()
    await expect(product).toBeHidden()
    await expect(page.locator("main")).toContainText("Belum lengkap: produk")
    await expectNotInCatalog(fresh)
  })

  test("a 900 character request imports whole and creates a clipped product", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const head = seed.unknownName("panjang")
    const request = `${head} ${unknownText(80)}`.slice(0, 900).trimEnd()
    expect(request.length).toBeGreaterThan(890)
    await wizardProducts(page, seed, client)
    await upload(page, [[1, null, request, 1, "PCS"]])
    await expect(
      page.getByText(/^Berhasil mengimpor 1 produk:.*1 belum ada di katalog/),
    ).toBeVisible()
    const main = page.locator("main")
    // Whole request kept, no offer.
    await expect(main.getByText(request, { exact: true })).toBeVisible()
    await expect(main).toContainText("Belum lengkap: produk")
    await expect(main.getByText("Belum dicek", { exact: true })).toHaveCount(1)
    await expectNoHorizontalScroll(page)

    await page.getByRole("button", { name: "Ubah produk 1" }).click()
    const product = page.getByRole("dialog", { name: "Ubah Produk Quotation" })
    await expect(product.getByLabel("Nama Produk Request *")).toHaveValue(request)
    await expect(
      product.getByText("Produk request belum ada di katalog.", { exact: false }),
    ).toBeVisible()
    await expect(product.getByLabel("Nama Produk Offer *")).toHaveValue("")
    await product.getByRole("button", { name: "Buat Produk Baru" }).click()
    const create = page.getByRole("dialog", { name: "Tambah Produk Baru" })
    const name = await create.getByLabel("Nama Produk *").inputValue()
    // Cut between words, within 500.
    expect(name.length).toBeGreaterThan(400)
    expect(name.length).toBeLessThanOrEqual(500)
    expect(request.startsWith(name)).toBe(true)
    expect(request[name.length]).toBe(" ")
    await create.getByRole("button", { name: "Tambahkan" }).click()
    await expect(create).toBeHidden()
    await expect(product.getByLabel("Nama Produk Offer *")).toHaveValue(name)
    await product.getByRole("button", { name: "Simpan Perubahan" }).click()
    await expect(product).toBeHidden()
    const made = await api<{ id: number; name: string }[]>(
      "GET",
      `/items?q=${encodeURIComponent(head)}`,
    )
    expect(made.map((m) => m.name)).toEqual([name])
    seed.track("item", made[0].id)

    // The saved draft keeps the request.
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByLabel("Waktu Pengiriman (Hari) *").fill("7")
    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByLabel("Syarat Pembayaran *").fill("30")
    await page.getByLabel("Masa Berlaku (Hari) *").fill("14")
    await page.getByRole("button", { name: "Buat Quotation" }).click()
    await expect(page).toHaveURL(/\/quotations$/)
    const created = await seed.adoptNewestQuotation(client)
    const [line] = (await seed.getQuotation(created)).items.filter((l) => l.itemType === "product")
    expect([line.requestedName, line.offeredItemId, line.isChecked]).toEqual([
      request,
      made[0].id,
      false,
    ])
  })

  test("IMPA codes typed in odd forms match their products", async ({ page, seed }) => {
    const client = await seed.client()
    const items = [await seed.item(), await seed.item(), await seed.item()]
    const [a, b, c] = items.map((i) => i.impaCode)
    const spaced = `${c.slice(0, 2)} ${c.slice(2, 4)} ${c.slice(4)}`
    await wizardProducts(page, seed, client)
    await upload(page, [
      [1, `IMPA ${a}`, seed.unknownName("satu"), 1, "PCS"],
      [2, `(${b})`, seed.unknownName("dua"), 1, "PCS"],
      [3, spaced, seed.unknownName("tiga"), 1, "PCS"],
      // A row number, never a code.
      [4, "12", seed.unknownName("empat"), 1, "PCS"],
    ])
    await expect(
      page.getByText(
        /^Berhasil mengimpor 4 produk: 0 dari quotation sebelumnya, 3 cocok dengan katalog, 0 perlu dicek, 1 belum ada di katalog\./,
      ),
    ).toBeVisible()
    const main = page.locator("main")
    for (const code of [a, b, c]) {
      // Request and offer show the bare code.
      await expect(main.getByText(`IMPA ${code}`, { exact: true })).toHaveCount(2)
    }
    for (const item of items) await expect(main).toContainText(item.name)
    await expect(main.getByText("IMPA 12", { exact: true })).toHaveCount(0)
  })
})

test.describe("line check on a saved draft", () => {
  test("the editor keeps check states across a reload", async ({ page, seed }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const lines = await Promise.all([1, 2, 3].map(() => seed.item({ vendor, cost: 10_000 })))
    const q = await seed.quotation({
      client,
      lines: lines.map((item) => ({ item, qty: 1, price: 20_000, unchecked: true })),
    })
    await editorProducts(page, q.id)
    await checkbox(page, 2).check()
    await expect.poll(() => storedChecks(seed, q.id)).toEqual([false, true, false])
    // Tidak Ditawarkan flips before the answer.
    const release = await holdRequests(page, "**/lines/*/offer")
    await page.getByRole("button", { name: "Tidak Ditawarkan produk 3" }).click()
    await expect(page.getByRole("button", { name: "Tawarkan produk 3" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    release()
    await expect
      .poll(async () =>
        (await seed.getQuotation(q.id)).items
          .filter((l) => l.itemType === "product")
          .map((l) => l.isAvailable),
      )
      .toEqual([true, true, false])
    await page.reload()
    await page.getByRole("button", { name: "Lanjut" }).click()
    await expect(checkbox(page, 1)).not.toBeChecked()
    await expect(checkbox(page, 2)).toBeChecked()
    await expect(checkbox(page, 3)).not.toBeChecked()
    await expect(page.getByRole("button", { name: "Tawarkan produk 3" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    await checkbox(page, 2).uncheck()
    await expect.poll(() => storedChecks(seed, q.id)).toEqual([false, false, false])
  })

  test("sending is refused with the count until every line is checked", async ({ page, seed }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const first = await seed.item({ vendor, cost: 10_000 })
    const second = await seed.item({ vendor, cost: 10_000 })
    const q = await seed.quotation({
      client,
      lines: [
        { item: first, qty: 1, price: 20_000, unchecked: true },
        { item: second, qty: 1, price: 20_000, unchecked: true, noOffer: true },
      ],
    })
    await page.goto(`/quotations/${q.id}`)
    const main = page.locator("main")
    await expect(main.getByText("Belum dicek", { exact: true })).toHaveCount(2)
    const notice = page.getByRole("status").filter({
      hasText:
        "Ada 2 produk belum siap dikirim. Lengkapi yang kurang dan tandai Sudah Dicek sebelum quotation dikirim.",
    })
    await expect(notice).toContainText(/Produk 1 \(.+\): belum dicek/)
    await expect(notice).toContainText(/Produk 2 \(.+\): belum dicek/)
    let dialog = await trySend(page)
    await expect(page.getByText("Ada 2 produk belum dicek.", { exact: false })).toBeVisible()
    await dialog.getByRole("button", { name: "Batal" }).click()

    await editorProducts(page, q.id)
    // Tidak Ditawarkan still needs a check.
    await checkbox(page, 1).check()
    await expect.poll(() => storedChecks(seed, q.id)).toEqual([true, false])
    await page.goto(`/quotations/${q.id}`)
    await expect(main.getByText("Belum dicek", { exact: true })).toHaveCount(1)
    dialog = await trySend(page)
    await expect(page.getByText("Ada 1 produk belum dicek.", { exact: false })).toBeVisible()
    await dialog.getByRole("button", { name: "Batal" }).click()

    await editorProducts(page, q.id)
    await checkbox(page, 2).check()
    await expect.poll(() => storedChecks(seed, q.id)).toEqual([true, true])
    await page.goto(`/quotations/${q.id}`)
    await expect(main.getByText("Belum dicek", { exact: true })).toHaveCount(0)
    await expect(page.getByRole("status").filter({ hasText: /produk belum/ })).toHaveCount(0)
    dialog = await trySend(page)
    await expect(dialog).toBeHidden()
    await expect(page.getByRole("button", { name: /^Status Dikirim/ })).toBeVisible()
  })

  test("the same RFQ imported again into a draft adds unchecked lines", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item({ vendor: await seed.vendor(), cost: 10_000 })
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 20_000 }] })
    const fresh = seed.unknownName("draf ganda")
    const rows = [
      [1, item.impaCode, item.name, 2, "PCS"],
      [2, null, fresh, 1, "PCS"],
    ]
    await editorProducts(page, q.id)
    await upload(page, rows)
    await expect.poll(() => storedChecks(seed, q.id)).toEqual([true, false, false])
    await upload(page, rows)
    await expect.poll(() => storedChecks(seed, q.id)).toEqual([true, false, false, false, false])
    await expect(page.getByText("Menampilkan 1-5 dari 5 produk")).toBeVisible()
    await expect(page.locator("main").getByText("Belum dicek", { exact: true })).toHaveCount(4)
    await expectNotInCatalog(fresh)

    // An imported unknown still asks to create.
    await page.getByRole("button", { name: "Ubah produk 5" }).click()
    const product = page.getByRole("dialog", { name: "Ubah Produk Quotation" })
    await product.getByRole("button", { name: "Buat Produk Baru" }).click()
    await expect(
      page.getByRole("dialog", { name: "Tambah Produk Baru" }).getByLabel("Nama Produk *"),
    ).toHaveValue(fresh)
  })

  test("a line another user holds cannot be checked, a stale view gets a toast", async ({
    browser,
    page,
    seed,
  }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const a = await seed.item({ vendor, cost: 10_000 })
    const b = await seed.item({ vendor, cost: 10_000 })
    const q = await seed.quotation({
      client,
      lines: [
        { item: a, qty: 1, price: 20_000, unchecked: true },
        { item: b, qty: 1, price: 20_000, unchecked: true },
      ],
    })
    const other = await secondEditor(browser)
    try {
      await editorProducts(page, q.id)
      await editorProducts(other.page, q.id)
      await other.page.getByRole("button", { name: "Ubah produk 2" }).click()
      await expect(other.page.getByRole("dialog", { name: "Ubah Produk Quotation" })).toBeVisible()
      // Live view disables the held line.
      await expect(page.getByText(`Sedang diubah oleh ${e2eUsers.operational.name}`)).toBeVisible()
      await expect(checkbox(page, 2)).toBeDisabled()
      await expect(checkbox(page, 1)).toBeEnabled()

      // A view that missed the claim.
      await other.page.getByRole("button", { name: "Batal" }).click()
      await expect(page.getByText(`Sedang diubah oleh ${e2eUsers.operational.name}`)).toHaveCount(0)
      await page.route("**/quotations/*/events", () => {})
      await page.reload()
      await page.getByRole("button", { name: "Lanjut" }).click()
      await expect(checkbox(page, 2)).toBeEnabled()
      await other.page.getByRole("button", { name: "Ubah produk 2" }).click()
      await expect(other.page.getByRole("dialog", { name: "Ubah Produk Quotation" })).toBeVisible()
      await checkbox(page, 2).click()
      await expect(page.getByText(`Sedang diubah oleh ${e2eUsers.operational.name}.`)).toBeVisible()
      // The refusal puts the truth back.
      await expect(checkbox(page, 2)).not.toBeChecked()
      expect(await storedChecks(seed, q.id)).toEqual([false, false])
      // Free the line for cleanup.
      await other.page.getByRole("button", { name: "Batal" }).click()
      await expect.poll(async () => (await seed.getQuotation(q.id)).locks.length).toBe(0)
    } finally {
      await other.close()
    }
  })
})

test.describe("line check as operational input", () => {
  test.use({ session: "operational_input" })

  test("the import flow never shows a selling price", async ({ page, seed }) => {
    const client = await seed.client()
    const vendor = await seed.vendor()
    const item = await seed.item({ vendor, cost: 70_000 })
    // This client's deal prices the item.
    const deal = await seed.quotation({ client, lines: [{ item, qty: 1, price: 123_400 }] })
    await seed.send(deal.id)
    const fresh = seed.unknownName("tanpa jual")
    const recs: unknown[] = []
    page.on("response", async (r) => {
      if (r.url().includes("/items/recommendations")) recs.push(await r.json())
    })

    await wizardProducts(page, seed, client)
    await upload(page, [
      [1, item.impaCode, item.name, 2, "PCS"],
      [2, null, fresh, 1, "PCS"],
    ])
    await expect(page.getByText(/^Berhasil mengimpor 2 produk:/)).toBeVisible()
    const main = page.locator("main")
    await expect(main).toContainText("Rp70.000")
    await expect(main).not.toContainText("Rp123.400")
    await expect(main).not.toContainText(/harga jual/i)
    expect(JSON.stringify(recs)).not.toContain("sellingPrice")

    await page.getByRole("button", { name: "Ubah produk 2" }).click()
    const product = page.getByRole("dialog", { name: "Ubah Produk Quotation" })
    await expect(product.getByLabel("Harga Jual Satuan *")).toHaveCount(0)
    await product.getByRole("button", { name: "Buat Produk Baru" }).click()
    const create = page.getByRole("dialog", { name: "Tambah Produk Baru" })
    await create.getByRole("button", { name: "Tambahkan" }).click()
    await expect(create).toBeHidden()
    await seed.adopt("item", fresh)
    await expect(product).not.toContainText(/harga jual/i)
    await product.getByRole("button", { name: "Batal" }).click()
    for (const line of [1, 2]) await checkbox(page, line).check()

    await page.getByRole("button", { name: "Lanjut" }).click()
    await page.getByLabel("Waktu Pengiriman (Hari) *").fill("7")
    await page.getByRole("button", { name: "Lanjut" }).click()
    await expect(main).not.toContainText(/harga jual|grand total/i)
    await expect(main).not.toContainText("Rp123.400")
    await page.getByLabel("Syarat Pembayaran *").fill("30")
    await page.getByLabel("Masa Berlaku (Hari) *").fill("14")
    await page.getByRole("button", { name: "Buat Quotation" }).click()
    await expect(page).toHaveURL(/\/quotations$/)
    const created = await seed.adoptNewestQuotation(client)
    // The head prices it later.
    const stored = await seed.getQuotation(created)
    const lines = stored.items.filter((l) => l.itemType === "product")
    expect(lines.map((l) => [l.isChecked, Number(l.sellingPrice)])).toEqual([
      [true, 0],
      [true, 0],
    ])
    await page.goto(`/quotations/${created}`)
    await expect(main).not.toContainText(/harga jual/i)
    await expect(main).not.toContainText("Rp123.400")
  })
})
