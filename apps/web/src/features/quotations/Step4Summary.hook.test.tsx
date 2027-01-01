import { QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { queryKeys } from "@/lib/query-keys"
import { button, click, mount as mountDom, type, unmount } from "@/test/dom"
import { testQueryClient } from "@/test/query"
import Step4Summary from "./Step4Summary"

vi.mock("@/components/shared/EntityLink", () => ({
  default: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))

// Countries seeded, so no fetch.
function mount(node: ReactNode): Promise<void> {
  const qc = testQueryClient()
  qc.setQueryData(queryKeys.countries.list(), [])
  return mountDom(<QueryClientProvider client={qc}>{node}</QueryClientProvider>)
}

const totals = {
  summaryTotalCost: 0,
  summaryTotal: 0,
  discounts: [],
  summarySubTotal: 0,
  summaryDpp: 0,
  summaryPpn: 0,
  summaryProfit: 0,
  summaryGrandTotal: 0,
}

const base = {
  shippingAddress: "",
  shippingTime: "",
  shippingCost: "",
  products: [],
  ...totals,
}

function text(): string {
  return document.body.textContent ?? ""
}

afterEach(unmount)

describe("Step4Summary terms", () => {
  it("asks a quotation for its payment and validity days", async () => {
    const terms = {
      paymentTerms: "",
      setPaymentTerms: vi.fn(),
      validityDays: "",
      setValidityDays: vi.fn(),
      clientRefNo: "",
      setClientRefNo: vi.fn(),
    }
    await mount(<Step4Summary {...base} terms={terms} />)
    expect(text()).toContain("Referensi dan Syarat")
    expect(text()).toContain("Isi syarat pembayaran dan masa berlaku")
  })

  // A PO keeps its quotation's terms.
  it("shows no terms when none are given", async () => {
    await mount(<Step4Summary {...base} />)
    expect(text()).not.toContain("Referensi dan Syarat")
    expect(text()).not.toContain("Syarat Pembayaran")
    expect(text()).not.toContain("wajib diisi")
    expect(document.querySelector("h2")?.textContent).toContain("Ringkasan Klien")
  })

  it("still lists line problems without terms", async () => {
    const fix = [{ id: 4, position: 2, name: "Tali Tambat", problems: ["satuan"] }]
    await mount(<Step4Summary {...base} linesToFix={fix} />)
    expect(text()).not.toContain("Referensi dan Syarat")
    expect(text()).toContain("Ada 1 produk yang perlu diperbaiki sebelum disimpan.")
    expect(text()).toContain("Produk 2 (Tali Tambat): satuan")
  })
})

describe("Step4Summary line notices", () => {
  const unsent = [
    { id: 5, position: 1, name: "Cat Kapal", problems: ["vendor", "harga beli"] },
    { id: 6, position: 3, name: "Kabel NYM", problems: ["harga jual"] },
  ]

  it("names each unfinished line and leads back to the product step", async () => {
    const go = vi.fn()
    await mount(<Step4Summary {...base} linesToComplete={unsent} onGoToProducts={go} />)
    expect(text()).toContain("Ada 2 produk belum lengkap.")
    expect(text()).toContain("Produk 1 (Cat Kapal): vendor, harga beli")
    expect(text()).toContain("Produk 3 (Kabel NYM): harga jual")
    await click(button("Ke Langkah Produk"))
    expect(go).toHaveBeenCalledTimes(1)
  })

  it("says not ready to send while a line is unchecked", async () => {
    const lines = [...unsent, { id: 7, position: 4, name: "Lampu", problems: ["belum dicek"] }]
    await mount(<Step4Summary {...base} linesToComplete={lines} />)
    expect(text()).toContain(
      "Ada 3 produk belum siap dikirim. Quotation tetap tersimpan sebagai Draf, tetapi harus dilengkapi dan dicek sebelum dikirim.",
    )
    expect(text()).not.toContain("produk belum lengkap.")
    expect(text()).toContain("Produk 4 (Lampu): belum dicek")
  })

  it("names a few lines and counts the rest", async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({
      id: i + 1,
      position: i + 1,
      name: `Barang ${i + 1}`,
      problems: ["vendor"],
    }))
    await mount(<Step4Summary {...base} linesToComplete={many} />)
    expect(text()).toContain("Produk 5 (Barang 5): vendor")
    expect(text()).not.toContain("Produk 6 (Barang 6)")
    expect(text()).toContain("dan 2 produk lainnya.")
  })

  it("asks a new quotation for a product", async () => {
    await mount(
      <Step4Summary
        {...base}
        noProductsText="Tambahkan minimal 1 produk sebelum membuat penawaran."
      />,
    )
    expect(text()).toContain("Tambahkan minimal 1 produk sebelum membuat penawaran.")
    expect(text()).not.toContain("Isi minimal 1 produk atau informasi pengiriman")
  })
})

describe("Step4Summary save notices", () => {
  it("says why a save is refused and opens the step that fixes it", async () => {
    const go = vi.fn()
    await mount(
      <Step4Summary
        {...base}
        notices={[
          { text: "Alamat pengiriman wajib diisi.", go, goLabel: "Ke Langkah Pengiriman" },
          { text: "Minta Kepala Operasional mengisinya." },
        ]}
      />,
    )
    expect(text()).toContain("Alamat pengiriman wajib diisi.")
    expect(text()).toContain("Minta Kepala Operasional mengisinya.")
    await click(button("Ke Langkah Pengiriman"))
    expect(go).toHaveBeenCalledTimes(1)
  })

  it("asks a PO for a product in its own words", async () => {
    await mount(<Step4Summary {...base} noProductsText="Tambahkan minimal 1 produk." />)
    expect(text()).toContain("Tambahkan minimal 1 produk.")
    expect(text()).not.toContain("informasi pengiriman")
  })
})

describe("Step4Summary client reference", () => {
  const terms = {
    paymentTerms: "30",
    setPaymentTerms: vi.fn(),
    validityDays: "14",
    setValidityDays: vi.fn(),
    clientRefNo: "",
    setClientRefNo: vi.fn(),
  }
  const client = {
    id: "7",
    name: "PT Laut Biru",
    contactName: "Budi",
    country: "ID",
  }
  const refInput = () => document.querySelector<HTMLInputElement>('input[maxlength="100"]')

  // Client number never stands in.
  it("takes the client's own reference", async () => {
    await mount(<Step4Summary {...base} terms={terms} currentClient={client} />)
    const input = refInput()
    if (!input) throw new Error("no reference input")
    expect(input.labels?.[0]?.textContent).toContain("No. Referensi Klien")
    expect(text()).not.toContain("Reference Number")
    await type(input, "V-26-2405-002-E")
    expect(terms.setClientRefNo).toHaveBeenCalledWith("V-26-2405-002-E")
  })

  it("is read-only while another user holds the header", async () => {
    await mount(<Step4Summary {...base} terms={terms} readOnly />)
    expect(refInput()?.disabled).toBe(true)
  })
})

// Rincian Biaya row labels.
function costLabels(): string[] {
  const title = [...document.querySelectorAll("h2")].find((h) => h.textContent === "Rincian Biaya")
  const rows = title?.parentElement?.querySelectorAll("dt") ?? []
  return [...rows].map((dt) => dt.firstChild?.textContent ?? "")
}

describe("Step4Summary cost rows", () => {
  // Shipping sits in Total, as on PDF.
  it("shows the PDF summary rows", async () => {
    await mount(
      <Step4Summary
        {...base}
        shippingCost="50"
        discounts={[
          { label: "Diskon Produk 2,5%", amount: 5 },
          { label: "Diskon Produk", amount: 3 },
        ]}
      />,
    )
    expect(costLabels()).toEqual([
      "Total",
      "Diskon Produk 2,5%",
      "Diskon Produk",
      "Sub Total",
      "DPP Nilai Lain",
      "PPN 12%",
      "Grand Total",
      "Total Harga Beli",
      "Total Estimasi Profit",
    ])
  })

  it("drops the discount row at 0 and shows no PPN", async () => {
    await mount(<Step4Summary {...base} withPPN={false} />)
    expect(costLabels()).toEqual([
      "Total",
      "Sub Total",
      "PPN",
      "Grand Total",
      "Total Harga Beli",
      "Total Estimasi Profit",
    ])
  })
})
