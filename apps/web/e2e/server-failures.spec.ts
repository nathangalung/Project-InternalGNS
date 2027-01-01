import type { Page } from "@playwright/test"
import { api } from "./support/sales"
import { expect, test } from "./support/seed"

// Failed loads and saves, and the way back.

const fault = {
  status: 500,
  contentType: "application/problem+json",
  body: JSON.stringify({
    status: 500,
    title: "Internal Server Error",
    detail: "deadlock detected",
  }),
}

// Reads fail from now on, counted.
async function failReads(page: Page, path: string): Promise<{ count: number }> {
  const failed = { count: 0 }
  await page.route(
    (url) => url.pathname.endsWith(path),
    (route) => {
      if (route.request().method() !== "GET") return route.fallback()
      failed.count += 1
      return route.fulfill(fault)
    },
  )
  return failed
}

const broken = (page: Page) => page.getByText("Terjadi Kesalahan")

test("a list that failed to load opens with Coba Lagi, the menu still there", async ({ page }) => {
  await failReads(page, "/api/v1/clients")
  await page.goto("/clients")
  await expect(broken(page)).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText("deadlock")).toHaveCount(0)
  await expect(page.locator("aside nav").getByRole("link", { name: "Clients" })).toBeVisible()
  await page.unrouteAll()
  await page.getByRole("button", { name: "Coba Lagi" }).click()
  await expect(page.getByRole("heading", { name: "Daftar Klien" })).toBeVisible()
  await expect(broken(page)).toHaveCount(0)
})

// The save lands, its reload does not.
test("an open quotation and invoice stay when a later read fails", async ({ page, seed }) => {
  const client = await seed.client()
  await seed.contact(client, `${seed.prefix} Sari`)
  const q = await seed.quotation({
    client,
    lines: [{ item: await seed.item(), qty: 1, price: 30_000 }],
  })
  const invoice = await seed.deliver(await seed.accept(q.id))

  for (const [path, opener, heading, read] of [
    [`/quotations/${q.id}`, "Ganti Narahubung", q.quotationNo, `/quotations/${q.id}`],
    [`/invoices/${q.id}`, "Ganti Penerima", invoice.invoiceNo, `/invoices/by-quotation/${q.id}`],
  ]) {
    await page.goto(path)
    const title = page.getByRole("heading", { name: heading })
    await expect(title).toBeVisible()
    await page.getByRole("button", { name: opener }).click()
    const dialog = page.getByRole("dialog", { name: opener })
    await dialog.getByRole("button", { name: new RegExp(`^${seed.prefix} Sari`) }).click()
    const failed = await failReads(page, read)
    await dialog.getByRole("button", { name: "Simpan" }).click()
    await expect(dialog).toBeHidden()
    // The first read and its retry.
    await expect.poll(() => failed.count, { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
    await page.waitForLoadState("networkidle")
    await expect(title).toBeVisible()
    await expect(broken(page)).toHaveCount(0)
    await page.unrouteAll()
  }
})

test("a client save survives a lost connection and a fault, then a double click saves once", async ({
  page,
  seed,
}) => {
  const name = seed.name("Klien Sinyal Putus")
  const answers: (() => Promise<void>)[] = []
  let sent = 0
  await page.route("**/api/v1/clients", (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    sent += 1
    if (sent === 1) return route.abort("connectionreset")
    if (sent === 2) return route.fulfill(fault)
    answers.push(() => route.continue())
  })
  await page.goto("/clients")
  await page.getByRole("button", { name: "Tambah Klien" }).click()
  const modal = page.getByRole("dialog", { name: "Tambah Klien" })
  await modal.getByLabel("Nama Perusahaan *").fill(name)
  await modal.getByLabel("Nama Narahubung *").fill(`${seed.prefix} Rina`)
  await modal.getByLabel("Nomor Telepon").fill("081234567890")
  const save = modal.getByRole("button", { name: /Simpan Data|Menyimpan/ })

  await save.click()
  await expect(modal.getByText(/^Koneksi terputus. Data ini mungkin sudah tersimpan/)).toBeVisible()
  await expect(modal.getByLabel("Nama Perusahaan *")).toHaveValue(name)

  await save.click()
  await expect(modal.getByText("Gagal menyimpan klien.")).toBeVisible()
  await expect(page.getByText("deadlock")).toHaveCount(0)
  await expect(modal.getByLabel("Nama Perusahaan *")).toHaveValue(name)

  // The third answer waits for 2 clicks.
  await save.dblclick({ force: true })
  await expect.poll(() => answers.length).toBe(1)
  await answers[0]()
  await expect(modal).toBeHidden()
  expect(sent).toBe(3)
  await seed.adopt("client", name)
  const rows = await api<{ name: string }[]>("GET", `/clients?q=${encodeURIComponent(name)}`)
  expect(rows.filter((r) => r.name === name)).toHaveLength(1)
})
