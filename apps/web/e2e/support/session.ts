import {
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
  type Response,
  request,
} from "@playwright/test"
import { ownIp } from "./api"
import { guardCsp } from "./csp"
import { apiURL, baseURL } from "./env"

// Own address per context.

export type StorageState = Awaited<ReturnType<APIRequestContext["storageState"]>>

// Routed, since CORS refuses X-Forwarded-For.
export async function routeClientIp(context: BrowserContext, ip: string): Promise<void> {
  await context.route(
    (url) => url.href.startsWith(apiURL),
    (route) => route.continue({ headers: { ...route.request().headers(), "x-forwarded-for": ip } }),
  )
}

// Own address for every request.
export async function isolateIp(context: BrowserContext): Promise<string> {
  const ip = ownIp()
  await routeClientIp(context, ip)
  return ip
}

// State carries only the refresh cookie.
export async function loginState(
  email: string,
  password: string,
  ip: string,
): Promise<StorageState> {
  const api = await request.newContext({ extraHTTPHeaders: { "x-forwarded-for": ip } })
  try {
    const data = { email, password }
    let res = await api.post(`${apiURL}/auth/login`, { data })
    if (res.status() === 429) {
      const wait = Number(res.headers()["retry-after"] ?? "60")
      await new Promise((r) => setTimeout(r, (wait + 1) * 1000))
      res = await api.post(`${apiURL}/auth/login`, { data })
    }
    if (!res.ok()) throw new Error(`login ${email}: ${res.status()} ${await res.text()}`)
    return await api.storageState()
  } finally {
    await api.dispose()
  }
}

// Resolves with the API answer.
export async function submitLogin(page: Page, email: string, password: string): Promise<Response> {
  await page.getByLabel("Email").fill(email)
  await page.getByLabel("Kata Sandi", { exact: true }).fill(password)
  const response = page.waitForResponse((r) => r.url().endsWith("/auth/login"))
  await page.getByRole("button", { name: "Masuk" }).click()
  return response
}

// A second, already signed-in reader.
export async function signedInContext(
  browser: Browser,
  user: { email: string; password: string },
): Promise<{ context: BrowserContext; page: Page }> {
  const ip = ownIp()
  const context = await browser.newContext({
    baseURL,
    locale: "id-ID",
    timezoneId: "Asia/Jakarta",
    storageState: await loginState(user.email, user.password, ip),
  })
  await routeClientIp(context, ip)
  // The test's fixture asserts these.
  await guardCsp(context)
  return { context, page: await context.newPage() }
}

// Holds matching requests until released.
export async function holdRequests(page: Page, glob: string): Promise<() => void> {
  let release = () => {}
  const held = new Promise<void>((r) => {
    release = r
  })
  await page.route(glob, async (route) => {
    await held
    await route.continue()
  })
  return release
}
