import { afterEach, describe, expect, it } from "vitest"
import { STORE_URL_ERROR } from "@/lib/store-link"
import { EMAIL_ERROR } from "@/lib/validation"
import { button, mount, unmount } from "@/test/dom"
import { EMPTY_VENDOR_FORM, type NewVendorForm } from "./productAddForm"
import VendorAddModal from "./VendorAddModal"

afterEach(unmount)

async function render(patch: Partial<NewVendorForm>) {
  const form = { ...EMPTY_VENDOR_FORM, name: "CV Maju", price: "1000", ...patch }
  await mount(
    <VendorAddModal open form={form} onChange={() => {}} onClose={() => {}} onSubmit={() => {}} />,
  )
  return button("Simpan")
}

// The hint turns red when refused.
const reachHint = () => document.querySelector<HTMLElement>("p[aria-live=polite]") as HTMLElement

describe("ProductAdd VendorAddModal", () => {
  it("refuses a vendor with no way to reach it", async () => {
    const save = await render({ contactName: "Budi" })
    expect(reachHint().className).toContain("text-error")
    expect(save.disabled).toBe(true)
  })

  it.each<[string, Partial<NewVendorForm>]>([
    ["a phone", { phone: "081234567890" }],
    ["an email", { email: "sales@vendor.example" }],
    ["a link", { link: "https://toko.example" }],
  ])("saves with %s alone", async (_name, patch) => {
    const save = await render(patch)
    expect(reachHint().className).not.toContain("text-error")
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
