import { randomBytes } from "node:crypto"
import type { LoginResponse, UserRow } from "../../src/types/generated"
import { apiURL } from "./env"

// Refresh token stays in a cookie.
export type Tokens = Pick<LoginResponse, "token">

export type User = UserRow

export type CallInit = RequestInit & { token?: string; ip?: string }

export async function call(path: string, init: CallInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  headers.set("content-type", "application/json")
  if (init.token) headers.set("authorization", `Bearer ${init.token}`)
  if (init.ip) headers.set("x-forwarded-for", init.ip)
  return fetch(`${apiURL}${path}`, { ...init, headers })
}

export async function expectOk(res: Response, what: string): Promise<Response> {
  if (!res.ok) throw new Error(`${what}: ${res.status} ${await res.text()}`)
  return res
}

// Own address keeps the shared login budget.
export function ownIp(): string {
  const [a, b, c] = randomBytes(3)
  return `10.${a}.${b}.${c}`
}

// Waits once when throttled.
export async function login(email: string, password: string, ip?: string): Promise<Tokens> {
  const body = JSON.stringify({ email, password })
  let res = await call("/auth/login", { method: "POST", body, ip })
  if (res.status === 429) {
    const wait = Number(res.headers.get("retry-after") ?? "60")
    await new Promise((r) => setTimeout(r, (wait + 1) * 1000))
    res = await call("/auth/login", { method: "POST", body, ip })
  }
  await expectOk(res, `login ${email}`)
  return (await res.json()) as Tokens
}

// Has upper case, digit and symbol.
export function generatePassword(): string {
  return `E2e!${randomBytes(9).toString("base64url")}7`
}

export async function findUser(admin: string, email: string): Promise<User> {
  const res = await expectOk(
    await call(`/users?q=${encodeURIComponent(email)}`, { token: admin }),
    `find ${email}`,
  )
  const match = ((await res.json()) as User[]).find((u) => u.email === email)
  if (!match) throw new Error(`user ${email} exists but was not found`)
  return match
}

// Reactivation resets the password.
export async function ensureUser(
  admin: string,
  user: { email: string; name: string; role: string },
  password: string,
): Promise<void> {
  const created = await call("/users", {
    method: "POST",
    token: admin,
    body: JSON.stringify({ ...user, password, isActive: true }),
  })
  if (created.status !== 409) {
    await expectOk(created, `create ${user.email}`)
    return
  }
  const existing = await findUser(admin, user.email)
  await expectOk(
    await call(`/users/${existing.id}`, {
      method: "PUT",
      token: admin,
      body: JSON.stringify({ ...user, isActive: true }),
    }),
    `reactivate ${user.email}`,
  )
  await expectOk(
    await call(`/users/${existing.id}/password`, {
      method: "PATCH",
      token: admin,
      body: JSON.stringify({ password }),
    }),
    `reset password ${user.email}`,
  )
}

// No user delete, only deactivation.
export async function deactivateUser(admin: string, email: string): Promise<void> {
  const u = await findUser(admin, email)
  await expectOk(
    await call(`/users/${u.id}`, {
      method: "PUT",
      token: admin,
      body: JSON.stringify({ email: u.email, name: u.name, role: u.role, isActive: false }),
    }),
    `deactivate ${email}`,
  )
}

export async function json<T>(res: Promise<Response>, what: string): Promise<T> {
  return (await (await expectOk(await res, what)).json()) as T
}

export async function send(
  token: string,
  method: string,
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
) {
  return expectOk(
    await call(path, {
      method,
      token,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    `${method} ${path}`,
  )
}
