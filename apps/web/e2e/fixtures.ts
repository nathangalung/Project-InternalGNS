import { readFileSync } from "node:fs"
import { test as base, expect } from "@playwright/test"
import { ownIp, type Tokens } from "./support/api"
import { guardCsp, takeViolations } from "./support/csp"
import { adminCredentials, authFile, type Role } from "./support/env"
import { loginState, routeClientIp } from "./support/session"

export { expect }

export type Session = Role | "anonymous"

// Superadmin password stays in the environment.
export type Saved = Tokens & { email?: string; password?: string }

export function savedTokens(role: Role): Saved {
  return JSON.parse(readFileSync(authFile(role), "utf8")) as Saved
}

function credentials(role: Role): { email: string; password: string } {
  if (role === "superadmin") return adminCredentials()
  const { email, password } = savedTokens(role)
  if (!email || !password) throw new Error(`setup saved no credentials for ${role}`)
  return { email, password }
}

// Own login, cookie and address per context.
export const test = base.extend<{
  session: Session
  clientIp: string
  cspGuard: boolean
  cspCheck: undefined
}>({
  session: ["superadmin", { option: true }],
  cspGuard: [true, { option: true }],
  cspCheck: [
    async ({ cspGuard }, use) => {
      takeViolations()
      await use(undefined)
      if (cspGuard) expect(takeViolations(), "content-policy violations").toEqual([])
    },
    { auto: true },
  ],
  context: async ({ context, clientIp }, use) => {
    await routeClientIp(context, clientIp)
    await guardCsp(context)
    await use(context)
  },
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructured argument
  clientIp: async ({}, use) => use(ownIp()),
  storageState: async ({ session, clientIp }, use) => {
    if (session === "anonymous") return use(undefined)
    const { email, password } = credentials(session)
    await use(await loginState(email, password, clientIp))
  },
})
