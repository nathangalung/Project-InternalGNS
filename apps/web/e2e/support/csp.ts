import { readFileSync } from "node:fs"
import type { BrowserContext, Page } from "@playwright/test"

// Policy read from the Caddyfile.
export type SitePolicy = { policy: string; enforced: boolean }

const caddyfile = new URL("../../../../deploy/caddy/Caddyfile", import.meta.url)
const header = /header (Content-Security-Policy(?:-Report-Only)?) "([^"]+)"/g
const apiSource = "https://{$API_HOST}"

export function sitePolicy(apiOrigin: string): SitePolicy {
  const found = [...readFileSync(caddyfile, "utf8").matchAll(header)]
  if (found.length !== 1) {
    throw new Error(`the Caddyfile sets ${found.length} content policies, expected one`)
  }
  const [, key, value] = found[0]
  if (value.split(apiSource).length !== 2) {
    throw new Error(`the content policy must name ${apiSource} once in connect-src`)
  }
  return {
    policy: value.replace(apiSource, apiOrigin),
    enforced: key === "Content-Security-Policy",
  }
}

// One list per worker, drained per test.
const seen: string[] = []

export function violations(): readonly string[] {
  return seen
}

export function takeViolations(): string[] {
  return seen.splice(0)
}

type Reporter = { __reportCsp?: (line: string) => void }

// Console also catches early refusals.
export async function guardCsp(context: BrowserContext): Promise<void> {
  await context.exposeBinding("__reportCsp", ({ page }, line: string) => {
    seen.push(`${page.url()}: ${line}`)
  })
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      const at = e.sourceFile ? ` at ${e.sourceFile}:${e.lineNumber}` : ""
      const sample = e.sample ? ` (${e.sample})` : ""
      ;(window as Reporter).__reportCsp?.(
        `${e.effectiveDirective} refused ${e.blockedURI || "inline"}${at}${sample}`,
      )
    })
  })
  const watch = (page: Page) =>
    page.on("console", (msg) => {
      if (/Content.Security.Policy/i.test(msg.text())) seen.push(`${page.url()}: ${msg.text()}`)
    })
  for (const page of context.pages()) watch(page)
  context.on("page", watch)
}
