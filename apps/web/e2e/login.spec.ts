import type { Page } from "@playwright/test"
import { test as base, expect, savedTokens } from "./fixtures"
import { call, generatePassword, ownIp } from "./support/api"
import { baseURL } from "./support/env"
import { isolateIp, signedInContext, submitLogin } from "./support/session"
import { uniqueTag } from "./support/unique-tag"
import { createUser, resetPassword, type SeedUser, setUser } from "./support/users"

// Own address avoids login throttling.

const WRONG = "Email atau kata sandi salah."
const THROTTLED = "Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi."

const test = base.extend<{ admin: string; user: SeedUser }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured argument
  admin: async ({}, use) => use(savedTokens("superadmin").token),
  user: async ({ admin }, use) => {
    const user = await createUser(admin, "finance", uniqueTag())
    await use(user)
    await setUser(admin, user, { isActive: false })
  },
})

test.use({ session: "anonymous" })

test.beforeEach(async ({ context, page }) => {
  await isolateIp(context)
  await page.goto("/login")
})

test("a wrong password is named as such, not as an expired session", async ({ page, user }) => {
  expect((await submitLogin(page, user.email, `${user.password}x`)).status()).toBe(401)
  await expect(page.getByText(WRONG)).toBeVisible()
  await expect(page.getByText(/Sesi berakhir/)).toHaveCount(0)
  await expect(page).toHaveURL(/\/login$/)
})

test("a malformed email is caught before any request", async ({ page }) => {
  let sent = false
  page.on("request", (req) => {
    if (req.url().endsWith("/auth/login")) sent = true
  })
  await page.getByLabel("Email").fill("bukan-email")
  await page.getByLabel("Kata Sandi", { exact: true }).fill("Sembarang1!")
  await expect(page.getByText("Format email tidak valid.")).toBeVisible()
  await expect(page.getByRole("button", { name: "Masuk" })).toBeDisabled()
  expect(sent).toBe(false)
})

// Sign-in sends addresses the write rule refuses.
test("an address the write rule refuses still reaches the server", async ({ page }) => {
  const email = `${uniqueTag().toLowerCase()}@x.c`
  await page.getByLabel("Email").fill(email)
  await expect(page.getByText("Format email tidak valid.")).toHaveCount(0)
  expect((await submitLogin(page, email, "Sembarang1!")).status()).toBe(401)
  await expect(page.getByText(WRONG)).toBeVisible()
})

test("the eleventh attempt in a minute is throttled with a readable message", async ({ page }) => {
  // Unknown address skips per-account backoff.
  const email = `${uniqueTag().toLowerCase()}@globalsakti.com`
  for (let i = 0; i < 10; i++) {
    expect((await submitLogin(page, email, "Salah123!")).status()).toBe(401)
    await expect(page.getByText(WRONG)).toBeVisible()
  }
  expect((await submitLogin(page, email, "Salah123!")).status()).toBe(429)
  await expect(page.getByText(THROTTLED)).toBeVisible()
  await expect(page.getByText(/Unexpected token|JSON/)).toHaveCount(0)
})

// Makes 9 misses over 2 addresses.
async function missUntilLastTry(user: SeedUser) {
  for (const [ip, tries] of [
    [ownIp(), 5],
    [ownIp(), 4],
  ] as const) {
    for (let i = 0; i < tries; i++) {
      const res = await call("/auth/login", {
        method: "POST",
        ip,
        body: JSON.stringify({ email: user.email, password: `${user.password}x` }),
      })
      expect(res.status).toBe(401)
    }
  }
}

// Browser timing measures the API delay.
async function timedLogin(page: Page, email: string, password: string) {
  const res = await submitLogin(page, email, password)
  return { status: res.status(), ms: res.request().timing().responseStart }
}

test("repeated misses slow the next attempt but never lock the owner out", async ({
  page,
  user,
}) => {
  test.slow()
  await missUntilLastTry(user)
  // Next attempt waits 4 seconds, no 401.
  const { status, ms } = await timedLogin(page, user.email, user.password)
  expect(status).toBe(200)
  expect(ms).toBeGreaterThan(3_500)
  await expect(page).toHaveURL(/\/dashboard\/finance$/)
  await expect(page.getByText(user.name, { exact: true })).toBeVisible()
})

test("an admin password reset clears the miss count", async ({ page, admin, user }) => {
  test.slow()
  await missUntilLastTry(user)
  const fresh = generatePassword()
  await resetPassword(admin, user.id, fresh)
  const { status, ms } = await timedLogin(page, user.email, fresh)
  expect(status).toBe(200)
  expect(ms).toBeLessThan(2_500)
  await expect(page).toHaveURL(/\/dashboard\/finance$/)
})

// Pathname only, API side.
const apiPath = (url: string) => new URL(url).pathname.match(/\/api\/v1(\/.*)$/)?.[1]

test("an expired access token is renewed without a trip to the login page", async ({
  browser,
  user,
}) => {
  const { context, page } = await signedInContext(browser, user)
  try {
    // First invoice list sends a refused token.
    let forged = false
    await page.route(
      (url) => apiPath(url.href) === "/invoices",
      async (route) => {
        if (forged) return route.continue()
        forged = true
        const headers = { ...route.request().headers(), authorization: "Bearer kedaluwarsa" }
        await route.continue({ headers })
      },
    )
    const refused = page.waitForResponse(
      (r) => apiPath(r.url()) === "/invoices" && r.status() === 401,
    )
    const replayed = page.waitForResponse(
      (r) => apiPath(r.url()) === "/invoices" && r.status() === 200,
    )
    await page.goto("/invoices")
    await refused
    await replayed
    await expect(page.getByRole("heading", { name: "Catatan Penjualan" })).toBeVisible()
    await expect(page).toHaveURL(/\/invoices$/)
  } finally {
    await context.close()
  }
})

test("signing out ends the session and its refresh cookie", async ({ browser, user }) => {
  const { context, page } = await signedInContext(browser, user)
  try {
    await page.goto("/")
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible()
    const cookie = (await context.cookies()).find((c) => c.name === "gns_refresh")
    expect(cookie).toBeTruthy()

    await page.getByRole("button", { name: "Keluar" }).click()
    await expect(page).toHaveURL(/\/login$/)
    // Logout expires the cookie.
    await expect
      .poll(async () => (await context.cookies()).some((c) => c.name === "gns_refresh"))
      .toBe(false)
    await page.goto("/invoices")
    await expect(page).toHaveURL(/\/login\?next=%2Finvoices$/)

    // The old cookie is dead server-side.
    const res = await call("/auth/refresh", {
      method: "POST",
      ip: ownIp(),
      headers: {
        cookie: `gns_refresh=${cookie?.value}`,
        origin: new URL(baseURL).origin,
        "X-GNS-CSRF": "1",
      },
    })
    expect(res.status).toBe(401)
  } finally {
    await context.close()
  }
})

test("a deep link opens after the login", async ({ page, user }) => {
  await page.goto("/invoices?status=paid")
  await expect(page).toHaveURL(/\/login\?next=/)
  await submitLogin(page, user.email, user.password)
  await expect(page).toHaveURL(/\/invoices\?status=paid$/)
  await expect(page.getByRole("heading", { name: "Catatan Penjualan" })).toBeVisible()
})
