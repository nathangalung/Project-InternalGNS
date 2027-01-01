import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "@/lib/api-client"
import { button, byRole, click, mount, type, unmount } from "@/test/dom"
import { problem } from "@/test/problem"
import type { UserRow } from "@/types/api"
import { PartialUserUpdateError } from "./api"
import UserDetail from "./UserDetail"

const calls = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), endSession: vi.fn(), me: 1 }))
vi.mock("@/features/users/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  get: calls.get,
}))
vi.mock("@/features/users/hooks", () => ({
  useUpdateUser: () => ({ isPending: false, mutateAsync: calls.save }),
  useEndOwnSession: () => calls.endSession,
}))
vi.mock("@/features/auth/hooks", () => ({ useMe: () => ({ data: { id: calls.me } }) }))
vi.mock("@/hooks/useNavTrail", () => ({ useNavTrail: () => ({ previous: { label: "Daftar" } }) }))
vi.mock("@/components/shared/NavTrail", () => ({ default: () => null }))

const user = {
  id: 7,
  name: "Ani",
  email: "ani@kantor",
  role: "superadmin",
  isActive: true,
} as UserRow

const nameField = () => document.querySelector("input[type=text]") as HTMLInputElement

beforeEach(() => {
  vi.clearAllMocks()
  calls.me = 1
  calls.get.mockResolvedValue(user)
  calls.save.mockResolvedValue(user)
})
afterEach(unmount)

describe("UserDetail save", () => {
  it("keeps the role and status another superadmin set meanwhile", async () => {
    calls.get.mockResolvedValue({ ...user, role: "finance", isActive: false })
    await mount(<UserDetail user={user} />)
    await type(nameField(), "Ani Baru")
    await click(button("Simpan Perubahan"))
    expect(calls.save).toHaveBeenCalledWith({
      id: 7,
      input: { name: "Ani Baru", email: "ani@kantor", role: "finance", isActive: false },
      endsOwnSession: false,
    })
  })

  it("deactivates an account whose older email fails today's rule", async () => {
    await mount(<UserDetail user={user} />)
    await click(byRole("switch")[0])
    await click(button("Simpan Perubahan"))
    expect(calls.save.mock.calls[0][0].input).toMatchObject({
      email: "ani@kantor",
      isActive: false,
    })
  })

  it("still refuses a new email that is malformed", async () => {
    await mount(<UserDetail user={user} />)
    await type(document.querySelector("input[type=email]") as HTMLInputElement, "ani@lain")
    await click(button("Simpan Perubahan"))
    expect(calls.save).not.toHaveBeenCalled()
  })

  it("a refused password keeps the saved profile and asks for the password again", async () => {
    calls.save.mockRejectedValueOnce(
      new PartialUserUpdateError(
        new ApiError(422, problem(422, { fields: { password: "Kata sandi terlalu umum." } }), "x"),
      ),
    )
    await mount(<UserDetail user={user} />)
    await type(nameField(), "Ani Baru")
    const password = document.querySelector("input[type=password]") as HTMLInputElement
    await type(password, "Contoh!Sandi2027")
    await click(button("Simpan Perubahan"))
    expect(byRole("alert")[0].textContent).toBe(
      "Profil tersimpan, tetapi kata sandi gagal diperbarui.",
    )
    expect(document.body.textContent).toContain("Kata sandi terlalu umum.")
    // The saved name stays saved.
    await type(password, "")
    expect(button("Simpan Perubahan").disabled).toBe(true)
  })

  it("a superadmin who retires their own account is signed out", async () => {
    calls.me = 7
    await mount(<UserDetail user={user} />)
    await click(byRole("switch")[0])
    await click(button("Simpan Perubahan"))
    expect(calls.save.mock.calls[0][0].endsOwnSession).toBe(true)
    expect(calls.endSession).toHaveBeenCalledOnce()
  })

  it("says so when the account cannot be read", async () => {
    calls.get.mockRejectedValue(new ApiError(503, null, "down"))
    await mount(<UserDetail user={user} />)
    await type(nameField(), "Ani Baru")
    await click(button("Simpan Perubahan"))
    expect(byRole("alert")[0].textContent).toBe("Gagal menyimpan perubahan.")
    expect(calls.save).not.toHaveBeenCalled()
  })
})
