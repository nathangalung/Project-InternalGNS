import { call, generatePassword, json, send, type User } from "./api"
import type { Role } from "./env"

export type SeedUser = User & { password: string }

// Throwaway account for a single test.
export async function createUser(token: string, role: Role, tag: string): Promise<SeedUser> {
  const password = generatePassword()
  const user = await json<User>(
    call("/users", {
      method: "POST",
      token,
      body: JSON.stringify({
        email: `${tag.toLowerCase()}@globalsakti.com`,
        name: `Pengguna ${tag}`,
        role,
        password,
        isActive: true,
      }),
    }),
    "create user",
  )
  return { ...user, password }
}

export async function setUser(
  token: string,
  user: User,
  patch: Partial<Pick<User, "role" | "isActive" | "name">>,
): Promise<void> {
  const next = { ...user, ...patch }
  await send(token, "PUT", `/users/${user.id}`, {
    email: next.email,
    name: next.name,
    role: next.role,
    isActive: next.isActive,
  })
}

export async function resetPassword(token: string, id: number, password: string): Promise<void> {
  await send(token, "PATCH", `/users/${id}/password`, { password })
}
