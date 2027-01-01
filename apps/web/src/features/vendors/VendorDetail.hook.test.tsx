import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ApiError } from "@/lib/api-client"
import { VENDOR_REACH_ERROR } from "@/lib/store-link"
import { button, byRole, click, mount, rerender, type, unmount } from "@/test/dom"
import { problem } from "@/test/problem"
import type { VendorRow } from "@/types/api"
import VendorDetail from "./VendorDetail"

const calls = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), remove: vi.fn() }))
const leave = vi.hoisted(() => ({ dirty: false, steps: [] as string[] }))

vi.mock("@/features/vendors/api", () => ({ get: calls.get }))
vi.mock("@/features/vendors/hooks", () => ({
  useDeleteVendor: () => ({ mutateAsync: calls.remove }),
  useUpdateVendor: () => ({ mutateAsync: calls.save, isPending: false }),
  useUploadVendorLogo: () => ({ mutate: vi.fn() }),
  useVendorItems: () => ({ data: { rows: [], total: 0 } }),
  useVendorLogoDownloadUrl: () => ({}),
}))
vi.mock("@/features/auth/hooks", () => ({ useMe: () => ({ data: { role: "operational" } }) }))
vi.mock("@/components/shared/NavTrail", () => ({ default: () => null }))
vi.mock("@/components/shared/Pagination", () => ({ default: () => null }))
vi.mock("@/components/shared/UnsavedDialog", () => ({ default: () => null }))
vi.mock("./VendorQuotations", () => ({ default: () => null }))
vi.mock("@/hooks/useNavTrail", () => ({
  useNavTrail: () => ({
    back: () => leave.steps.push("back"),
    previous: { label: "Daftar Vendor" },
  }),
}))
vi.mock("@/hooks/useObjectUrl", () => ({ useObjectUrl: () => "" }))
vi.mock("@/hooks/useUnsavedGuard", () => ({
  useUnsavedGuard: (dirty: boolean) => {
    leave.dirty = dirty
    return { blocker: {}, release: () => leave.steps.push("release") }
  },
}))
vi.mock("@/lib/useListScreen", () => ({
  useListScreen: () => ({ itemsPerPage: 10, startIndex: 0, totalPagesOf: () => 1 }),
  usePageWithin: () => {},
}))

const vendor = {
  id: 7,
  name: "CV Contoh",
  contactName: "Budi",
  phone: "081111111111",
  isActive: true,
} as VendorRow

// Vendor without any contact way.
const unreachable = { ...vendor, phone: undefined } as VendorRow

const field = (label: string) => {
  const tag = [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))
  return document.getElementById(tag?.htmlFor ?? "") as HTMLInputElement
}

beforeEach(() => {
  leave.steps = []
  calls.get.mockResolvedValue(vendor)
  calls.save.mockResolvedValue(vendor)
})
afterEach(async () => {
  await unmount()
  vi.resetAllMocks()
})

it("an active vendor with no way to reach it is not saved", async () => {
  calls.get.mockResolvedValue(unreachable)
  await mount(<VendorDetail vendor={unreachable} />)
  await type(field("Nama Narahubung"), "Rina")
  await click(button("Simpan Perubahan"))
  expect(document.body.textContent).toContain(VENDOR_REACH_ERROR)
  expect(field("Nomor Telepon").getAttribute("aria-invalid")).toBe("true")
  expect(calls.save).not.toHaveBeenCalled()
  // A phone alone is enough.
  await type(field("Nomor Telepon"), "081111111112")
  expect(field("Email").getAttribute("aria-invalid")).toBeNull()
  await click(button("Simpan Perubahan"))
  expect(calls.save).toHaveBeenCalledOnce()
})

it("a vendor with no way to reach it can still be retired", async () => {
  calls.get.mockResolvedValue(unreachable)
  await mount(<VendorDetail vendor={unreachable} />)
  await click(byRole("switch")[0])
  await click(button("Simpan Perubahan"))
  expect(calls.save.mock.calls[0][0]).toMatchObject({
    id: 7,
    input: { phone: "", isActive: false },
  })
})

it("a save refused because another user took the only phone asks for a way again", async () => {
  calls.save.mockRejectedValue(
    new ApiError(
      422,
      problem(422, {
        fields: {
          phone: VENDOR_REACH_ERROR,
          email: VENDOR_REACH_ERROR,
          storeUrl: VENDOR_REACH_ERROR,
          location: VENDOR_REACH_ERROR,
        },
      }),
      "refused",
    ),
  )
  await mount(<VendorDetail vendor={vendor} />)
  await type(field("Nama Narahubung"), "Rina")
  await click(button("Simpan Perubahan"))
  expect(document.body.textContent?.split(VENDOR_REACH_ERROR)).toHaveLength(2)
  expect(field("Nama Narahubung").value).toBe("Rina")
  expect(leave.dirty).toBe(true)
})

it("a vendor that cannot be read is not overwritten", async () => {
  calls.get.mockRejectedValueOnce(new ApiError(503, null, "down"))
  await mount(<VendorDetail vendor={vendor} />)
  await type(field("Nama Narahubung"), "Rina")
  await click(button("Simpan Perubahan"))
  expect(byRole("alert").map((a) => a.textContent)).toContain("Gagal menyimpan perubahan")
  expect(calls.save).not.toHaveBeenCalled()
  expect(field("Nama Narahubung").value).toBe("Rina")
  // The next try goes through.
  const saved = { ...vendor, contactName: "Rina" }
  calls.save.mockResolvedValue(saved)
  await click(button("Simpan Perubahan"))
  await rerender(<VendorDetail vendor={saved} />)
  expect(calls.save).toHaveBeenCalledOnce()
  expect(leave.dirty).toBe(false)
})

it("a deleted vendor leaves without asking for typed input", async () => {
  await mount(<VendorDetail vendor={vendor} />)
  await type(field("Nama Narahubung"), "Rina")
  await click(button("Hapus Permanen"))
  const confirm = [...byRole("dialog")[0].querySelectorAll("button")].pop()
  await click(confirm as HTMLButtonElement)
  expect(leave.steps).toEqual(["release", "back"])
})
