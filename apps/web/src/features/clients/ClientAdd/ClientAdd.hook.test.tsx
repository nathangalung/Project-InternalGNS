import { afterEach, expect, it, vi } from "vitest"
import { mount, type, unmount } from "@/test/dom"
import ClientAdd from "."

vi.mock("@/features/clients/hooks", () => {
  const idle = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })
  return { useCreateClient: idle, useCreateContact: idle, useUploadClientLogo: idle }
})
vi.mock("@/features/countries/CountryCombobox", () => ({ default: () => null }))

const input = (label: string) => {
  const el = [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))
  return document.getElementById(el?.htmlFor ?? "") as HTMLInputElement
}
// What a screen reader adds.
const described = (label: string) =>
  (input(label).getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ")
    .trim()

afterEach(unmount)

it("asks for a phone or an email before the save and on both fields", async () => {
  await mount(<ClientAdd open onOpenChange={() => {}} />)
  expect(described("Email")).toBe("Isi minimal 1: Nomor Telepon atau Email.")
  await type(input("Nama Perusahaan"), "PT Uji")
  await type(input("Nama Narahubung"), "Rina")
  for (const label of ["Nomor Telepon", "Email"]) {
    expect(described(label)).toBe("Isi email atau nomor telepon.")
    expect(input(label).getAttribute("aria-invalid")).toBe("true")
  }
  await type(input("Email"), "rina@example.com")
  expect(input("Nomor Telepon").getAttribute("aria-invalid")).toBeNull()
})

it.each([
  ["Nomor Telepon", "12"],
  ["Email", "rina"],
  ["NPWP", "12"],
  ["Nomor TKU", "12"],
])("ties the error of %s to its input", async (label, bad) => {
  await mount(<ClientAdd open onOpenChange={() => {}} />)
  await type(input("Nama Perusahaan"), "PT Uji")
  await type(input("Nama Narahubung"), "Rina")
  const before = described(label)
  await type(input(label), bad)
  expect(input(label).getAttribute("aria-invalid")).toBe("true")
  expect(described(label)).not.toBe(before)
  expect(described(label)).not.toBe("")
})
