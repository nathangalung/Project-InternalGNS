import type { Browser, Page } from "@playwright/test"
import { savedTokens } from "./fixtures"
import { e2eUsers } from "./support/env"
import { api, expectNotInCatalog } from "./support/sales"
import { expect, test } from "./support/seed"
import { signedInContext } from "./support/session"
import { xlsx } from "./support/xlsx"

// Both users edit the same draft.

const operationalName = e2eUsers.operational.name

// The operational editor, in its own browser.
async function secondEditor(browser: Browser): Promise<{ page: Page; close: () => Promise<void> }> {
  const { email, password } = savedTokens("operational")
  if (!email || !password) throw new Error("setup saved no operational credentials")
  const { context, page } = await signedInContext(browser, { email, password })
  return { page, close: () => context.close() }
}

async function toStep(page: Page, step: number): Promise<void> {
  const next = page.getByRole("button", { name: "Lanjut" })
  await expect(next).toBeEnabled()
  for (let i = 1; i < step; i++) await next.click()
}

test.describe("live quotation editing", () => {
  test("editors change different lines at once and see each other live", async ({
    browser,
    page,
    seed,
  }) => {
    const client = await seed.client()
    const first = await seed.item()
    const second = await seed.item()
    const q = await seed.quotation({
      client,
      lines: [
        { item: first, qty: 1, price: 10_000 },
        { item: second, qty: 1, price: 20_000 },
      ],
    })
    const other = await secondEditor(browser)
    try {
      await page.goto(`/quotations/${q.id}/edit`)
      await toStep(page, 2)
      await other.page.goto(`/quotations/${q.id}/edit`)
      await toStep(other.page, 2)

      // Operational opens line 2, shown taken here.
      await other.page.getByRole("button", { name: "Ubah produk 2" }).click()
      const theirs = other.page.getByRole("dialog", { name: "Ubah Produk Quotation" })
      await expect(theirs).toBeVisible()
      await expect(page.getByText(`Sedang diubah oleh ${operationalName}`)).toBeVisible()
      await expect(page.getByRole("button", { name: "Ubah produk 2" })).toBeDisabled()
      await expect(page.getByRole("button", { name: "Hapus produk 2" })).toBeDisabled()

      // Line 1 stays free here.
      await page.getByRole("button", { name: "Ubah produk 1" }).click()
      const mine = page.getByRole("dialog", { name: "Ubah Produk Quotation" })
      await mine.getByLabel("Jumlah Produk *").fill("6")
      await mine.getByRole("button", { name: "Simpan Perubahan" }).click()
      await expect(mine).toBeHidden()

      await theirs.getByLabel("Jumlah Produk *").fill("9")
      await theirs.getByRole("button", { name: "Simpan Perubahan" }).click()
      await expect(theirs).toBeHidden()

      // Both saves show on both pages.
      await expect
        .poll(async () =>
          (await seed.getQuotation(q.id)).items
            .filter((it) => it.itemType === "product")
            .map((it) => Number(it.qty)),
        )
        .toEqual([6, 9])
      await expect(page.getByText(`Sedang diubah oleh ${operationalName}`)).toHaveCount(0)
      await expect(page.getByRole("button", { name: "Ubah produk 2" })).toBeEnabled()
      for (const p of [page, other.page]) {
        await expect(p.locator("main")).toContainText("Produk 1")
        await expect.poll(() => p.locator("main").innerText()).toMatch(/\b6\b[\s\S]*\b9\b/)
      }
    } finally {
      await other.close()
    }
  })

  test("the header is edited by a single person at a time", async ({ browser, page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 25_000 }] })
    const other = await secondEditor(browser)
    try {
      // Operational editor holds the header first.
      await other.page.goto(`/quotations/${q.id}/edit`)
      await toStep(other.page, 4)
      await expect(other.page.getByLabel(/Masa Berlaku/)).toBeEnabled()

      await page.goto(`/quotations/${q.id}/edit`)
      await toStep(page, 4)
      await expect(
        page.getByText(
          `Klien, narahubung, pengiriman, syarat pembayaran, masa berlaku dan diskon sedang diubah oleh ${operationalName}`,
        ),
      ).toBeVisible()
      await expect(page.getByLabel(/Masa Berlaku/)).toBeDisabled()

      // Their save frees the header.
      await other.page.getByLabel(/Masa Berlaku/).fill("21")
      await other.page.getByRole("button", { name: "Simpan" }).click()
      await expect(other.page).toHaveURL(new RegExp(`/quotations/${q.id}$`), { timeout: 15_000 })
      await expect(page.getByLabel(/Masa Berlaku/)).toBeEnabled()
      await expect(page.getByLabel(/Masa Berlaku/)).toHaveValue("21")
      await expect.poll(async () => (await seed.getQuotation(q.id)).validityDays).toBe(21)
    } finally {
      await other.close()
    }
  })

  test("the contact belongs to the header and its change shows up live", async ({
    browser,
    page,
    seed,
  }) => {
    const client = await seed.client()
    const item = await seed.item()
    const second = `${seed.prefix} Narahubung Kedua`
    const secondId = await seed.contact(client, second)
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 25_000 }] })
    const other = await secondEditor(browser)
    try {
      // Picking a contact claims the header.
      await other.page.goto(`/quotations/${q.id}/edit`)
      const theirPick = other.page.getByRole("button", { name: new RegExp(`^${second}`) })
      await theirPick.click()
      await expect(theirPick).toHaveAttribute("aria-pressed", "true")

      // Contact stays read-only, naming the holder.
      await page.goto(`/quotations/${q.id}/edit`)
      await expect(
        page.getByText(
          `Klien, narahubung, pengiriman, syarat pembayaran, masa berlaku dan diskon sedang diubah oleh ${operationalName}`,
        ),
      ).toBeVisible()
      const pick = page.getByRole("button", { name: new RegExp(`^${second}`) })
      await expect(pick).toBeDisabled()
      await expect(pick).toHaveAttribute("aria-pressed", "false")

      await toStep(other.page, 4)
      await expect(other.page.getByLabel(/Masa Berlaku/)).toBeEnabled()

      // Their save frees the contact here.
      await other.page.getByRole("button", { name: "Simpan" }).click()
      await expect(other.page).toHaveURL(new RegExp(`/quotations/${q.id}$`), { timeout: 15_000 })
      await expect.poll(async () => (await seed.getQuotation(q.id)).contactId).toBe(secondId)
      await expect(pick).toHaveAttribute("aria-pressed", "true")
      await expect(pick).toBeEnabled()
    } finally {
      await other.close()
    }
  })

  test("a client change waits for the header and shows up live", async ({
    browser,
    page,
    seed,
  }) => {
    const client = await seed.client()
    const sister = await seed.client({ label: "Klien Saudara" })
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 25_000 }] })
    const other = await secondEditor(browser)
    try {
      await other.page.goto(`/quotations/${q.id}/edit`)
      const theirChange = other.page.getByRole("button", { name: "Ganti Klien" })
      await expect(theirChange).toBeVisible()

      // Ganti Klien claims the header.
      await page.goto(`/quotations/${q.id}/edit`)
      await page.getByRole("button", { name: "Ganti Klien" }).click()
      await expect(
        other.page.getByText(
          /^Klien, narahubung, pengiriman, syarat pembayaran, masa berlaku dan diskon sedang/,
        ),
      ).toBeVisible()
      await expect(theirChange).toHaveCount(0)

      const dialog = page.getByRole("dialog", { name: "Ganti Klien" })
      await dialog.getByRole("textbox", { name: "Cari klien" }).fill(sister.name)
      await dialog.getByRole("button").filter({ hasText: sister.name }).click()
      await dialog
        .getByRole("button")
        .filter({ hasText: `${seed.prefix} Narahubung` })
        .click()
      await dialog.getByRole("button", { name: "Simpan Klien" }).click()
      await expect(dialog).toBeHidden()

      // Move and freed header reach the other.
      await expect(other.page.getByRole("button").filter({ hasText: sister.name })).toBeVisible()
      await expect(theirChange).toBeVisible()
      await expect.poll(async () => (await seed.getQuotation(q.id)).companyClientId).toBe(sister.id)
    } finally {
      await other.close()
    }
  })

  // Unknown unit is fixed through edit.
  test("an imported line without a known unit is fixed through its edit", async ({
    page,
    seed,
  }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 25_000 }] })
    const fresh = seed.unknownName("impor")
    const file = xlsx({
      rows: [
        ["No", "Kode IMPA", "Nama", "Jumlah", "Satuan"],
        [1, null, fresh, 2, "GLN"],
      ],
    })

    await page.goto(`/quotations/${q.id}/edit`)
    await toStep(page, 2)
    await page.locator('input[type="file"][accept=".csv,.xlsx"]').setInputFiles({
      name: "permintaan.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: file,
    })
    await expect(page.getByText("Satuan belum diisi.")).toBeVisible()
    await expectNotInCatalog(fresh)

    await page.getByRole("button", { name: "Ubah produk 2" }).click()
    const product = page.getByRole("dialog", { name: "Ubah Produk Quotation" })
    await product.getByRole("combobox", { name: "Satuan *" }).click()
    await page.getByRole("option", { name: /^PCS/ }).click()
    await product.getByRole("button", { name: "Simpan Perubahan" }).click()
    await expect(product).toBeHidden()
    await expect(page.getByText("Satuan belum diisi.")).toHaveCount(0)
    // Imported lines start unchecked.
    const checked = async () =>
      (await seed.getQuotation(q.id)).items.find((it) => it.requestedName === fresh)?.isChecked
    expect(await checked()).toBe(false)
    await page.getByRole("checkbox", { name: "Sudah Dicek produk 2" }).check()
    await expect.poll(checked).toBe(true)
    // Delete saves at once, so confirm.
    const ask = page.getByRole("dialog", { name: "Hapus Produk Ini dari Quotation?" })
    await page.getByRole("button", { name: "Hapus produk 1" }).click()
    await ask.getByRole("button", { name: "Batal" }).click()
    await expect(ask).toBeHidden()
    await expect(page.locator("main")).toContainText("Produk 2")
    await page.getByRole("button", { name: "Hapus produk 1" }).click()
    await ask.getByRole("button", { name: "Hapus Produk" }).click()
    await expect(page.locator("main")).not.toContainText("Produk 2")
    await expect
      .poll(async () =>
        (await seed.getQuotation(q.id)).items
          .filter((it) => it.itemType === "product")
          .map((it) => [it.requestedName, it.unitId !== undefined]),
      )
      .toEqual([[fresh, true]])
  })

  test("insert, move and note a line in the middle", async ({ page, seed }) => {
    const client = await seed.client()
    const items = [await seed.item(), await seed.item(), await seed.item()]
    const q = await seed.quotation({
      client,
      lines: items.slice(0, 2).map((item, i) => ({ item, qty: i + 1, price: 25_000 })),
    })
    const order = async () =>
      (await seed.getQuotation(q.id)).items
        .filter((it) => it.itemType === "product")
        .map((it) => [it.lineNumber, it.requestedName, Number(it.qty)])

    await page.goto(`/quotations/${q.id}/edit`)
    await toStep(page, 2)
    await page.getByRole("button", { name: "Sisipkan produk di atas produk 2" }).click()
    const product = page.getByRole("dialog", { name: "Tambah Produk ke Quotation" })
    await product.getByLabel("Nama Produk Request *").fill(items[2].name)
    await product.getByLabel("Nama Produk Offer *").fill(items[2].name)
    await page.getByRole("option", { name: items[2].name }).click()
    await product.getByLabel("Jumlah Produk *").fill("9")
    await product.getByLabel("Note Internal").fill("Beli di toko langganan")
    await product.getByRole("button", { name: "Simpan Data" }).click()
    await expect(product).toBeHidden()
    await expect.poll(order).toEqual([
      [1, items[0].name, 1],
      [2, items[2].name, 9],
      [3, items[1].name, 2],
    ])
    await expect(page.locator("main")).toContainText("Note Internal: Beli di toko langganan")
    await expect(page.getByText(/^Dimasukkan /).first()).toBeVisible()

    await page.getByRole("button", { name: "Pindah produk 3 ke nomor lain" }).click()
    const move = page.getByRole("dialog", { name: "Pindah ke Nomor" })
    await move.getByLabel(/^Nomor Baru/).fill("4")
    await expect(move.getByRole("button", { name: "Pindahkan" })).toBeDisabled()
    await move.getByLabel(/^Nomor Baru/).fill("1")
    await move.getByRole("button", { name: "Pindahkan" }).click()
    await expect.poll(order).toEqual([
      [1, items[1].name, 2],
      [2, items[0].name, 1],
      [3, items[2].name, 9],
    ])
  })

  // Product table keeps a page.
  test("deleting the last line on the last page shows the page before", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const lines = Array.from({ length: 6 }, (_, i) => ({ item, qty: i + 1, price: 25_000 }))
    const q = await seed.quotation({ client, lines })

    await page.goto(`/quotations/${q.id}/edit`)
    await toStep(page, 2)
    await page.getByRole("button", { name: "2", exact: true }).last().click()
    await expect(page.getByText("Menampilkan 6-6 dari 6 produk").first()).toBeVisible()
    await page.getByRole("button", { name: "Hapus produk 6" }).click()
    await page
      .getByRole("dialog", { name: "Hapus Produk Ini dari Quotation?" })
      .getByRole("button", { name: "Hapus Produk" })
      .click()

    await expect(page.getByText("Menampilkan 1-5 dari 5 produk").first()).toBeVisible()
    await expect(page.getByRole("button", { name: "Hapus produk 5" })).toBeVisible()
    await expect(page.getByRole("button", { name: "1", exact: true }).first()).toHaveAttribute(
      "aria-current",
      "page",
    )
  })

  test("a change saved elsewhere shows up without a reload", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 25_000 }] })

    await page.goto(`/quotations/${q.id}/edit`)
    await toStep(page, 2)
    await expect(page.locator("main")).toContainText("Produk 1")
    // A second line and new terms.
    await seed.extendQuotation(q.id, {
      client,
      lines: [{ item, qty: 3, price: 30_000 }],
      validityDays: 45,
    })
    await expect(page.locator("main")).toContainText("Produk 2")
    for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "Lanjut" }).click()
    await expect(page.getByLabel(/Masa Berlaku/)).toHaveValue("45")
  })

  test("requests changed elsewhere show up in the open card", async ({ page, seed }) => {
    const client = await seed.client()
    const item = await seed.item()
    const q = await seed.quotation({ client, lines: [{ item, qty: 1, price: 25_000 }] })
    const text = `${seed.prefix} tali tambang`
    const path = `/quotations/${q.id}/requests`

    await page.goto(`/quotations/${q.id}/edit`)
    await toStep(page, 2)
    const expand = page.getByRole("button", { name: "Tampilkan" })
    if (await expand.isVisible()) await expand.click()
    await expect(page.getByText("(0 permintaan)")).toBeVisible()

    // Another user adds, saves, deletes a request.
    const added = await api<{ id: number; rowVersion: number }>("POST", path, {
      lineNo: 1,
      requestText: text,
    })
    await expect(page.getByRole("row", { name: new RegExp(text) })).toBeVisible()
    const body = {
      lineNo: 1,
      requestText: `${text} 16mm`,
      matchStatus: "pending",
      sourceType: "manual",
    }
    await api("PUT", `${path}/${added.id}`, body, { "If-Match": String(added.rowVersion) })
    await expect(page.getByRole("row", { name: new RegExp(`${text} 16mm`) })).toBeVisible()
    // Old version save is refused.
    await expect(
      api("PUT", `${path}/${added.id}`, body, { "If-Match": String(added.rowVersion) }),
    ).rejects.toMatchObject({ status: 409 })
    await api("DELETE", `${path}/${added.id}`)
    await expect(page.getByText("(0 permintaan)")).toBeVisible()
  })
})
