import { afterEach, describe, expect, it } from "vitest"
import { STORE_URL_ERROR, VENDOR_REACH_ERROR } from "@/lib/store-link"
import { EMAIL_ERROR } from "@/lib/validation"
import { button, mount, unmount } from "@/test/dom"
import { EMPTY_VENDOR_FORM, type NewVendorForm } from "./helpers"
import VendorAddModal from "./VendorAddModal"

afterEach(unmount)

async function render(patch: Partial<NewVendorForm>) {
  const form = { ...EMPTY_VENDOR_FORM, nama: "CV Maju", harga: "1000", ...patch }
  await mount(
    <VendorAddModal open form={form} onChange={() => {}} onClose={() => {}} onSubmit={() => {}} />,
  )
  return button("Simpan")
}

describe("ProductAdd VendorAddModal", () => {
  it("refuses a vendor with no way to reach it", async () => {
    const save = await render({ narahubung: "Budi" })
    expect(document.body.textContent).toContain(VENDOR_REACH_ERROR)
    expect(save.disabled).toBe(true)
  })

  it.each<[string, Partial<NewVendorForm>]>([
    ["a phone", { telepon: "081234567890" }],
    ["an email", { email: "sales@vendor.example" }],
    ["a link", { link: "https://toko.example" }],
  ])("saves with %s alone", async (_name, patch) => {
    const save = await render(patch)
    expect(document.body.textContent).not.toContain(VENDOR_REACH_ERROR)
    expect(save.disabled).toBe(false)
  })

  it.each<[string, Partial<NewVendorForm>, string]>([
    ["a bad link", { link: "ftp://toko.example" }, STORE_URL_ERROR],
    ["a bad email", { email: "bukan email" }, EMAIL_ERROR],
  ])("holds the save on %s", async (_name, patch, message) => {
    const save = await render(patch)
    expect(document.body.textContent).toContain(message)
    expect(save.disabled).toBe(true)
  })

  it("orders the fields", async () => {
    await render({})
    const labels = [...document.querySelectorAll("label")].map((l) => l.textContent)
    expect(labels).toEqual([
      "Nama Vendor *",
      "Nama Narahubung (Opsional)",
      "Nomor Telepon",
      "Email",
      "Link Toko",
      "Harga Beli (Rp) *",
    ])
  })
})
