import { QueryClientProvider } from "@tanstack/react-query"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import * as vendorsApi from "@/features/vendors/api"
import { ApiError } from "@/lib/api-client"
import { STORE_URL_ERROR, VENDOR_REACH_ERROR } from "@/lib/store-link"
import { button, click, mount, type, unmount } from "@/test/dom"
import { testQueryClient } from "@/test/query"
import type { VendorRow } from "@/types/api"
import VendorAddModal from "./VendorAddModal"

vi.mock("@/features/vendors/api")

function Harness() {
  const [qc] = useState(testQueryClient)
  return (
    <QueryClientProvider client={qc}>
      <VendorAddModal open onOpenChange={() => {}} />
    </QueryClientProvider>
  )
}

afterEach(async () => {
  await unmount()
  vi.mocked(vendorsApi.create).mockReset()
})

// Input by its label text.
function field(label: string): HTMLInputElement {
  const lbl = [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))
  const el = lbl && document.getElementById(lbl.htmlFor)
  if (!(el instanceof HTMLInputElement)) throw new Error(`no field ${label}`)
  return el
}

const save = () => button("Simpan Vendor")

describe("VendorAddModal", () => {
  it("needs a name and a way to reach the vendor", async () => {
    vi.mocked(vendorsApi.create).mockResolvedValue({ id: 1 } as VendorRow)
    await mount(<Harness />)

    await type(field("Nama Vendor"), "CV Maju")
    expect(document.body.textContent).toContain(VENDOR_REACH_ERROR)
    expect(save().disabled).toBe(true)

    await type(field("Link Toko"), "ftp://toko.example")
    expect(document.body.textContent).toContain(STORE_URL_ERROR)
    expect(save().disabled).toBe(true)

    // No address, email or phone.
    await type(field("Link Toko"), " https://toko.example/maju ")
    expect(document.body.textContent).not.toContain(VENDOR_REACH_ERROR)
    expect(save().disabled).toBe(false)

    await click(save())
    expect(vi.mocked(vendorsApi.create).mock.calls[0]?.[0]).toEqual({
      name: "CV Maju",
      contactName: undefined,
      phone: undefined,
      email: undefined,
      storeUrl: "https://toko.example/maju",
      location: undefined,
      isActive: true,
    })
  })

  it("saves with a phone alone and sends every field", async () => {
    vi.mocked(vendorsApi.create).mockResolvedValue({ id: 2 } as VendorRow)
    await mount(<Harness />)

    await type(field("Nama Vendor"), "CV Laut")
    await type(field("Nama Narahubung"), " Budi ")
    await type(field("Nomor Telepon"), "081234567890")
    expect(document.body.textContent).not.toContain(VENDOR_REACH_ERROR)
    expect(save().disabled).toBe(false)

    await click(save())
    expect(vi.mocked(vendorsApi.create).mock.calls[0]?.[0]).toEqual({
      name: "CV Laut",
      contactName: "Budi",
      phone: "081234567890",
      email: undefined,
      storeUrl: undefined,
      location: undefined,
      isActive: true,
    })
  })

  it.each([
    ["a server fault", new ApiError(500, null, "internal server error"), "Gagal menyimpan vendor."],
    ["a lost answer", new Error("Koneksi terputus."), "Koneksi terputus."],
  ])("explains %s in Indonesian", async (_name, err, want) => {
    vi.mocked(vendorsApi.create).mockRejectedValue(err)
    await mount(<Harness />)
    await type(field("Nama Vendor"), "CV Maju")
    await type(field("Nomor Telepon"), "081234567890")
    await click(save())
    expect(document.body.textContent).toContain(want)
    expect(document.body.textContent).not.toContain("internal server error")
  })

  it("lets an inactive vendor go without a way to reach it", async () => {
    await mount(<Harness />)
    await type(field("Nama Vendor"), "CV Lama")
    expect(save().disabled).toBe(true)
    await click(document.querySelector<HTMLButtonElement>('[role="switch"]') as HTMLButtonElement)
    expect(document.body.textContent).not.toContain(VENDOR_REACH_ERROR)
    expect(save().disabled).toBe(false)
  })

  it("orders the fields and marks the optional fields", async () => {
    await mount(<Harness />)
    const labels = [...document.querySelectorAll("label")].map((l) => l.textContent)
    expect(labels).toEqual([
      "Nama Vendor *",
      "Nama Narahubung (Opsional)",
      "Nomor Telepon",
      "Email",
      "Link Toko",
      "Alamat",
    ])
    expect(document.body.textContent).toContain(
      "Isi minimal 1: Nomor Telepon, Email, Link Toko atau Alamat.",
    )
    expect(document.body.textContent).not.toContain("SKU Vendor")
  })
})
