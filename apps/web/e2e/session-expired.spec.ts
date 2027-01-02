import type { Page } from "@playwright/test"
import { test as base, expect, savedTokens } from "./fixtures"
import { call, generatePassword } from "./support/api"
import { signedInContext, submitLogin } from "./support/session"
import { uniqueTag } from "./support/unique-tag"
import { createUser, resetPassword, type SeedUser, setUser } from "./support/users"

// A reset revokes every token of the user.

const test = base.extend<{ admin: string; user: SeedUser; tab: Page }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured argument
  admin: async ({}, use) => use(savedTokens("superadmin").token),
  user: async ({ admin }, use) => {
    const user = await createUser(admin, "finance", uniqueTag())
    await use(user)
    await setUser(admin, user, { isActive: false })
  },
  tab: async ({ browser, user }, use) => {
    const { context, page } = await signedInContext(browser, user)
    await use(page)
    await context.close()
  },
})

test.use({ session: "anonymous" })

const login = (page: Page) => page.getByRole("dialog", { name: "Sesi Berakhir" })
const leave = (page: Page) => page.getByRole("dialog", { name: "Keluar dari Halaman Ini?" })

// A typed entry whose save finds no session.
async function saveWithoutSession(page: Page, admin: string, user: SeedUser, note: string) {
  await page.goto("/cash-entries")
  await page.getByRole("button", { name: "Tambah Catatan" }).click()
  const form = page.getByRole("dialog", { name: "Tambah Catatan Kas" })
  await form.getByRole("button", { name: "Masuk" }).click()
  await form.getByLabel(/^Jumlah/).fill("750.000")
  await form.getByLabel(/^Kategori/).fill("Setoran Modal")
  await form.getByLabel(/^Keterangan/).fill(note)
  const fresh = generatePassword()
  await resetPassword(admin, user.id, fresh)
  await form.getByRole("button", { name: "Simpan" }).click()
  await expect(login(page)).toBeVisible()
  return fresh
}

async function storedNotes(admin: string, note: string) {
  const res = await call(`/cash-entries?q=${encodeURIComponent(note)}`, { token: admin })
  return Number(res.headers.get("X-Total-Count"))
}

test("logging in again finishes the save the ended session held", async ({ tab, admin, user }) => {
  const note = uniqueTag()
  const fresh = await saveWithoutSession(tab, admin, user, note)
  await expect(login(tab).getByLabel("Email")).toHaveValue(user.email)
  await expect(login(tab).getByLabel("Kata Sandi", { exact: true })).toBeFocused()

  await test.step("a stray Escape asks before the input goes", async () => {
    await tab.keyboard.press("Escape")
    await expect(leave(tab)).toBeVisible()
    await leave(tab).getByRole("button", { name: "Kembali" }).click()
    await expect(login(tab)).toBeVisible()
  })

  await test.step("a wrong password stays in the dialog", async () => {
    await login(tab).getByLabel("Kata Sandi", { exact: true }).fill("Salah123!")
    await login(tab).getByRole("button", { name: "Masuk", exact: true }).click()
    await expect(login(tab).getByText("Email atau kata sandi salah.")).toBeVisible()
  })

  await login(tab).getByLabel("Kata Sandi", { exact: true }).fill(fresh)
  await login(tab).getByRole("button", { name: "Masuk", exact: true }).click()
  await expect(tab.getByRole("dialog")).toHaveCount(0)
  await expect(tab).toHaveURL(/\/cash-entries$/)
  await expect(tab.getByRole("row").filter({ hasText: note })).toContainText("Rp750.000")
  expect(await storedNotes(admin, note)).toBe(1)
})

test("another user starts at the dashboard and saves nothing", async ({ tab, admin, user }) => {
  const note = uniqueTag()
  await saveWithoutSession(tab, admin, user, note)
  const other = await createUser(admin, "operational", uniqueTag())
  try {
    await login(tab).getByLabel("Email").fill(other.email)
    await login(tab).getByLabel("Kata Sandi", { exact: true }).fill(other.password)
    await login(tab).getByRole("button", { name: "Masuk", exact: true }).click()
    await expect(tab.getByRole("heading", { name: "Dashboard" })).toBeVisible()
    await expect(tab).toHaveURL(/\/dashboard\/operations$/)
    await expect(tab.getByText(other.name, { exact: true })).toBeVisible()
    await expect(tab.getByRole("link", { name: "Cash & Bank", includeHidden: true })).toHaveCount(0)
    expect(await storedNotes(admin, note)).toBe(0)
  } finally {
    await setUser(admin, other, { isActive: false })
  }
})

test("leaving goes to the login page and saves nothing", async ({ tab, admin, user }) => {
  const note = uniqueTag()
  const fresh = await saveWithoutSession(tab, admin, user, note)
  await login(tab).getByRole("button", { name: "Tutup" }).click()
  await leave(tab).getByRole("button", { name: "Keluar" }).click()
  await expect(tab).toHaveURL(/\/login$/)
  expect((await submitLogin(tab, user.email, fresh)).status()).toBe(200)
  await expect(tab.getByRole("heading", { name: "Dashboard" })).toBeVisible()
  expect(await storedNotes(admin, note)).toBe(0)
})

test("a login in another tab resumes the page", async ({ tab, admin, user }) => {
  const second = await tab.context().newPage()
  await second.goto("/clients")
  await expect(second.getByRole("heading", { name: "Daftar Klien" })).toBeVisible()
  const note = uniqueTag()
  const fresh = await saveWithoutSession(tab, admin, user, note)
  await second.getByPlaceholder(/^Cari/).fill("tidak ada")
  await expect(login(second)).toBeVisible()
  await login(second).getByLabel("Kata Sandi", { exact: true }).fill(fresh)
  await login(second).getByRole("button", { name: "Masuk", exact: true }).click()
  await expect(tab.getByRole("dialog")).toHaveCount(0)
  await expect(second.getByRole("dialog")).toHaveCount(0)
  await expect(tab.getByRole("row").filter({ hasText: note })).toBeVisible()
})
