import { act } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ApiError } from "@/lib/api-client"
import { button, byRole, click, mount, settle, type, unmount } from "@/test/dom"
import { problem } from "@/test/problem"
import type { ClientRow } from "@/types/api"
import ClientDetail from "./ClientDetail"

const api = vi.hoisted(() => ({ get: vi.fn(), updateContact: vi.fn(), createContact: vi.fn() }))
const hooks = vi.hoisted(() => ({
  update: vi.fn(),
  createContact: vi.fn(),
  updateContact: vi.fn(),
  deleteClient: vi.fn(),
  role: "superadmin",
}))
const leave = vi.hoisted(() => ({ dirty: false, steps: [] as string[] }))
const country = vi.hoisted(() => ({ pick: (_code: string) => {} }))

vi.mock("@/features/clients/api", () => api)
vi.mock("@/features/clients/hooks", () => {
  const idle = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })
  return {
    useClientContacts: () => ({ data: [{ id: 1, name: "Budi", phone: "081111111111" }] }),
    useClientLogoDownloadUrl: () => ({}),
    useCreateContact: () => ({ mutate: hooks.createContact }),
    useDeleteClient: () => ({ mutateAsync: hooks.deleteClient }),
    useDeleteContact: idle,
    useUpdateClient: () => ({ mutateAsync: hooks.update }),
    useUpdateContact: () => ({ mutate: hooks.updateContact }),
    useUploadClientLogo: idle,
  }
})
vi.mock("@/features/auth/hooks", () => ({ useMe: () => ({ data: { role: hooks.role } }) }))
vi.mock("@/features/countries/CountryCombobox", () => ({
  default: (p: { onCodeChange: (code: string) => void }) => {
    country.pick = p.onCodeChange
    return null
  },
}))
vi.mock("@/components/shared/NavTrail", () => ({ default: () => null }))
vi.mock("@/components/shared/UnsavedDialog", () => ({ default: () => null }))
vi.mock("./ClientQuotations", () => ({ default: () => null }))
vi.mock("@/hooks/useNavTrail", () => ({
  useNavTrail: () => ({
    back: () => leave.steps.push("back"),
    previous: { label: "Daftar Klien" },
  }),
}))
vi.mock("@/hooks/useObjectUrl", () => ({ useObjectUrl: () => "" }))
vi.mock("@/hooks/useUnsavedGuard", () => ({
  useUnsavedGuard: (dirty: boolean) => {
    leave.dirty = dirty
    return { blocker: {}, release: () => leave.steps.push("release") }
  },
}))

const client = {
  id: 5,
  name: "PT Contoh",
  countryCode: "IDN",
  npwp: "0123456789012345",
  tkuId: "0123456789012345000000",
  isActive: true,
  contactId: 1,
  contactName: "Budi",
  contactPhone: "081111111111",
} as ClientRow

// Input by label, last wins.
function field(label: string): HTMLInputElement {
  const tag = [...document.querySelectorAll("label")].reverse().find((l) => l.textContent === label)
  return document.getElementById(tag?.htmlFor ?? "") as HTMLInputElement
}

beforeEach(() => {
  hooks.role = "superadmin"
  leave.steps = []
  api.get.mockResolvedValue(client)
  hooks.update.mockResolvedValue(client)
})
afterEach(async () => {
  await unmount()
  vi.resetAllMocks()
})

it("a new NPWP asks for its TKU before saving", async () => {
  await mount(<ClientDetail client={client} />)
  await type(field("NPWP"), "9999999999999999")
  expect(field("Nomor TKU").getAttribute("aria-invalid")).toBe("true")
  await click(button("Simpan Perubahan"))
  expect(hooks.update).not.toHaveBeenCalled()
  await type(field("Nomor TKU"), "9999999999999999000000")
  await click(button("Simpan Perubahan"))
  expect(hooks.update.mock.calls[0][0].input.tkuId).toBe("9999999999999999000000")
})

it("a new country drops the refused NPWP and TKU", async () => {
  await mount(<ClientDetail client={client} />)
  await type(field("NPWP"), "9999999999999999")
  await click(button("Simpan Perubahan"))
  expect(hooks.update).not.toHaveBeenCalled()
  await act(async () => country.pick("SGP"))
  expect(field("Nomor TKU").getAttribute("aria-invalid")).toBeNull()
  await click(button("Simpan Perubahan"))
  expect(hooks.update.mock.calls[0][0].input.countryCode).toBe("SGP")
})

it("a stored bad TKU shows but blocks no other edit", async () => {
  const storedClient = { ...client, tkuId: "abc" }
  api.get.mockResolvedValue(storedClient)
  await mount(<ClientDetail client={storedClient} />)
  expect(field("Nomor TKU").getAttribute("aria-invalid")).toBe("true")
  await type(field("Email"), "baru@contoh.test")
  await click(button("Simpan Perubahan"))
  expect(hooks.update.mock.calls[0][0].input.tkuId).toBe("abc")
})

it("a typed phone never reaches another main contact", async () => {
  await mount(<ClientDetail client={client} />)
  await type(field("Nomor Telepon"), "081111111119")
  api.get.mockResolvedValue({
    ...client,
    contactId: 2,
    contactName: "Sari",
    contactPhone: "0822222222",
  })
  await click(button("Simpan Perubahan"))
  expect(api.updateContact).not.toHaveBeenCalled()
  expect(hooks.update).not.toHaveBeenCalled()
  expect(document.querySelector("[role=alert]")?.textContent).toContain("sudah berganti")
  expect(field("Nomor Telepon").value).toBe("0822222222")
  // The rest still saves.
  await click(button("Simpan Perubahan"))
  expect(api.updateContact).not.toHaveBeenCalled()
})

it("a foreign client's contact keeps its country and plus", async () => {
  await mount(<ClientDetail client={{ ...client, countryCode: "SGP", npwp: "", tkuId: "" }} />)
  await click(button("+ Tambah Narahubung"))
  await type(field("Nama *"), "Tan")
  await type(field("Nomor Telepon"), "+65 9123 4567")
  await act(async () => button("Simpan").click())
  await settle()
  expect(hooks.createContact.mock.calls[0][0].input).toMatchObject({
    phone: "+6591234567",
    countryCode: "SGP",
  })
})

it("the main phone and the contact edit keep a leading plus", async () => {
  await mount(<ClientDetail client={client} />)
  await type(field("Nomor Telepon"), "+65 9123 4567")
  expect(field("Nomor Telepon").value).toBe("+6591234567")
  await click(button("Ubah narahubung Budi"))
  await type(field("Nomor Telepon"), "+65 9123 4568")
  await click(button("Simpan"))
  expect(hooks.updateContact.mock.calls[0][0].input.phone).toBe("+6591234568")
})

it("a reader sees a faded status switch", async () => {
  hooks.role = "finance_input"
  await mount(<ClientDetail client={client} />)
  const toggle = document.querySelector<HTMLButtonElement>("[role=switch]")
  expect(toggle?.disabled).toBe(true)
  expect(toggle?.className).toContain("disabled:opacity-60")
})

it("a new main phone keeps the contact's own name and country", async () => {
  await mount(<ClientDetail client={client} />)
  await type(field("Nomor Telepon"), "081111111119")
  await click(button("Simpan Perubahan"))
  expect(api.updateContact).toHaveBeenCalledWith(5, 1, {
    name: "Budi",
    phone: "081111111119",
    countryCode: "",
  })
  expect(hooks.update).toHaveBeenCalledOnce()
})

it("a first phone makes the client's main contact", async () => {
  const alone = { ...client, contactId: undefined, contactName: undefined, contactPhone: undefined }
  api.get.mockResolvedValue(alone)
  await mount(<ClientDetail client={alone} />)
  await type(field("Nomor Telepon"), "081111111119")
  await click(button("Simpan Perubahan"))
  expect(api.createContact).toHaveBeenCalledWith(5, {
    name: "PT Contoh",
    phone: "081111111119",
    countryCode: "IDN",
  })
  expect(hooks.update).toHaveBeenCalledOnce()
})

it("a refused save keeps what was typed and says why", async () => {
  hooks.update.mockRejectedValue(new ApiError(503, null, "down"))
  await mount(<ClientDetail client={client} />)
  await type(field("Email"), "baru@contoh.test")
  await click(button("Simpan Perubahan"))
  expect(byRole("alert").map((a) => a.textContent)).toEqual(["Gagal menyimpan perubahan"])
  expect(field("Email").value).toBe("baru@contoh.test")
  hooks.update.mockResolvedValue({ ...client, email: "baru@contoh.test" })
  await click(button("Simpan Perubahan"))
  expect(byRole("alert")).toEqual([])
  expect(leave.dirty).toBe(false)
})

it("a typed new contact counts as typed input", async () => {
  await mount(<ClientDetail client={client} />)
  await click(button("+ Tambah Narahubung"))
  expect(leave.dirty).toBe(false)
  await type(field("Nama *"), "Tan")
  expect(leave.dirty).toBe(true)
})

it("an open contact edit counts as typed input", async () => {
  await mount(<ClientDetail client={client} />)
  await click(button("Ubah narahubung Budi"))
  expect(leave.dirty).toBe(true)
})

it("a contact edit shows a taken email on its field", async () => {
  hooks.updateContact.mockImplementation((_v, { onError }) =>
    onError(
      new ApiError(422, problem(422, { fields: { email: "Email sudah dipakai." } }), "taken"),
    ),
  )
  await mount(<ClientDetail client={client} />)
  await click(button("Ubah narahubung Budi"))
  await type(field("Email"), "sama@contoh.test")
  await click(button("Simpan"))
  expect(field("Email").getAttribute("aria-invalid")).toBe("true")
  await type(field("Email"), "lain@contoh.test")
  expect(field("Email").getAttribute("aria-invalid")).toBeNull()
})

it("a deleted client leaves without asking for typed input", async () => {
  hooks.deleteClient.mockResolvedValue(undefined)
  await mount(<ClientDetail client={client} />)
  await type(field("Email"), "baru@contoh.test")
  await click(button("Hapus Permanen"))
  const confirm = [...byRole("dialog")[0].querySelectorAll("button")].pop()
  await click(confirm as HTMLButtonElement)
  expect(leave.steps).toEqual(["release", "back"])
})
