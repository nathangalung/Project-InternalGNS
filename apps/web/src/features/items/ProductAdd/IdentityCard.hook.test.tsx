import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import Modal from "@/components/shared/Modal"
import { IMPA_ERROR, impaCodeError } from "@/lib/impa"
import type { LookupFailure } from "@/lib/lookup"
import { button, byRole, click, mount, press, type, unmount } from "@/test/dom"
import {
  type CatalogItem,
  type DropdownKey,
  INITIAL_FORM,
  type ProductAddFormData,
} from "./helpers"
import IdentityCard from "./IdentityCard"

const CATALOG: CatalogItem[] = [
  { id: 1, kode: "330212", nama: "Baut Baja" },
  { id: 2, kode: "", nama: "Mur Kuningan" },
]

type Spies = {
  onPickProduct: (item: CatalogItem) => void
  onAddNew: () => void
  onClose: () => void
}

function Harness({
  spies,
  matches,
  failure = null,
  po = false,
}: {
  spies: Spies
  matches: CatalogItem[]
  failure?: LookupFailure | null
  po?: boolean
}) {
  const [form, setForm] = useState<ProductAddFormData>(INITIAL_FORM)
  const [open, setOpen] = useState<DropdownKey | null>(null)
  const change = (key: keyof ProductAddFormData, value: string) =>
    setForm((f) => ({ ...f, [key]: value }))
  return (
    <Modal title="Tambah Produk ke Quotation" onClose={spies.onClose}>
      <IdentityCard
        form={form}
        onChange={change}
        productCatalog={matches}
        productMatches={matches}
        productOpen={open === "product"}
        satuanOptions={["PCS", "KG"]}
        setOpenDropdown={setOpen}
        closeIfMatch={(key) => setOpen((d) => (d === key ? null : d))}
        isProductFilled={form.nama.trim().length > 0}
        isSatuanFilled={form.satuan.length > 0}
        onAddProductNew={spies.onAddNew}
        onPickProduct={(p) => {
          spies.onPickProduct(p)
          setForm((f) => ({ ...f, itemId: p.id, kodeImpa: p.kode, nama: p.nama }))
        }}
        requestImpaError={impaCodeError(form.requestedKodeImpa)}
        productFailure={failure}
        offerCodeEditable={po}
        offerCodeError={po ? impaCodeError(form.kodeImpa) : null}
      />
      <output>{JSON.stringify(form)}</output>
    </Modal>
  )
}

function spies(): Spies {
  return { onPickProduct: vi.fn(), onAddNew: vi.fn(), onClose: vi.fn() }
}

function field(label: string): HTMLInputElement {
  const lbl = [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))
  const el = document.getElementById(lbl?.htmlFor ?? "")
  if (!(el instanceof HTMLInputElement)) throw new Error(`no field ${label}`)
  return el
}

function form(): ProductAddFormData {
  return JSON.parse(document.querySelector("output")?.textContent ?? "{}")
}

afterEach(unmount)

describe("IdentityCard pickers", () => {
  it("keeps the request code in its own field and names a bad one", async () => {
    await mount(<Harness spies={spies()} matches={[]} />)
    const code = field("Kode IMPA Request")
    await type(code, "19010")
    expect(code.getAttribute("aria-invalid")).toBe("true")
    expect(document.body.textContent).toContain(IMPA_ERROR)
    await type(code, "190106")
    expect(code.hasAttribute("aria-invalid")).toBe(false)
    expect(form().requestedKodeImpa).toBe("190106")
    expect(form().requestedNama).toBe("")
  })

  it("says a catalog lookup failed instead of claiming no match, and retries it", async () => {
    const failure = { onRetry: vi.fn(), retrying: false }
    await mount(<Harness spies={spies()} matches={[]} failure={failure} />)
    await type(field("Nama Produk Offer"), "mur")
    expect(byRole("alert").map((a) => a.textContent)).toEqual([
      "Gagal memuat katalog produk.Coba Lagi",
    ])
    await click(button("Coba Lagi"))
    expect(failure.onRetry).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).toContain("Gagal memuat katalog produk.")
    expect(document.body.textContent).not.toContain("Tidak ada hasil")
    // Off-catalog products can still be added.
    expect(button("Tambah Produk Baru")).toBeTruthy()
  })

  it("picks an offer with the pointer and reaches Tambah Produk Baru", async () => {
    const s = spies()
    await mount(<Harness spies={s} matches={CATALOG} />)
    await type(field("Nama Produk Offer"), "mur")
    await click(byRole("option")[1])
    expect(s.onPickProduct).toHaveBeenCalledWith(CATALOG[1])
    expect([form().kodeImpa, form().nama]).toEqual(["", "Mur Kuningan"])
    expect(field("Kode IMPA Offer").value).toBe("-")

    await type(field("Nama Produk Offer"), "zz")
    const addNew = [...document.querySelectorAll("button")].find(
      (b) => b.textContent === "Tambah Produk Baru",
    )
    addNew?.click()
    expect(s.onAddNew).toHaveBeenCalled()
  })

  it("unlocks the unit select once an offer exists and picks from the keyboard", async () => {
    await mount(<Harness spies={spies()} matches={CATALOG} />)
    const [unit] = byRole("combobox", "Satuan *")
    expect(unit.hasAttribute("data-disabled")).toBe(true)
    expect(unit.textContent).toBe("Pilih satuan")

    await type(field("Nama Produk Offer"), "Barang baru")
    await press("Escape", field("Nama Produk Offer"))
    unit.focus()
    await press("ArrowDown", unit)
    await press("ArrowDown")
    await press("Enter")
    expect(form().satuan).toBe("KG")
  })
})

describe("IdentityCard request", () => {
  // A pick would overwrite the client's words.
  it("keeps the typed request as plain text with no catalog list", async () => {
    await mount(<Harness spies={spies()} matches={CATALOG} />)
    const request = field("Nama Produk Request")
    await type(request, "Lamp LED 13W E27")
    expect(byRole("option")).toEqual([])
    await press("ArrowDown", request)
    await press("Enter", request)
    expect(form().requestedNama).toBe("Lamp LED 13W E27")
    expect(form().requestedItemId).toBeUndefined()
  })

  it("leaves the offer code read-only outside a PO", async () => {
    await mount(<Harness spies={spies()} matches={CATALOG} />)
    expect(field("Kode IMPA Offer").readOnly).toBe(true)
    expect(document.body.textContent).not.toContain("dicetak di Surat Jalan")
  })

  it("lets a PO type its own offer code and names a bad one", async () => {
    await mount(<Harness spies={spies()} matches={CATALOG} po />)
    expect(document.body.textContent).toContain(
      "Nama, kode dan jumlah ini yang dicetak di Surat Jalan dan Invoice.",
    )
    const code = field("Kode IMPA Offer")
    expect(code.readOnly).toBe(false)
    await type(code, "7902")
    expect(code.getAttribute("aria-invalid")).toBe("true")
    expect(document.body.textContent).toContain(IMPA_ERROR)
    await type(code, "790269")
    expect(code.hasAttribute("aria-invalid")).toBe(false)
    expect(form().kodeImpa).toBe("790269")
  })
})
