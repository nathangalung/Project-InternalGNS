import { describe, expect, it } from "vitest"
import { taxErrors, taxForm, taxInput } from "./purchaseTaxForm"

const today = "2026-12-30"

describe("tax invoice form", () => {
  it("starts from what is stored", () => {
    expect(taxForm({ ppnAmount: "0.00" })).toEqual({
      ppnAmount: "",
      taxInvoiceNo: "",
      taxInvoiceDate: "",
    })
    expect(
      taxForm({ ppnAmount: "11000.00", taxInvoiceNo: "010", taxInvoiceDate: "2026-12-01" }),
    ).toEqual({
      ppnAmount: "11000",
      taxInvoiceNo: "010",
      taxInvoiceDate: "2026-12-01",
    })
  })

  it.each([
    [{ ppnAmount: "", taxInvoiceNo: "", taxInvoiceDate: "" }, {}],
    [{ ppnAmount: "11", taxInvoiceNo: "010", taxInvoiceDate: "2026-12-01" }, {}],
    [
      { ppnAmount: "11", taxInvoiceNo: "010", taxInvoiceDate: "" },
      { taxInvoiceNo: "Isi nomor dan tanggal faktur pajak, atau kosongkan keduanya." },
    ],
    [
      { ppnAmount: "11", taxInvoiceNo: "010", taxInvoiceDate: "2026-12-31" },
      { taxInvoiceDate: "Tanggal faktur pajak tidak boleh setelah hari ini." },
    ],
    [
      { ppnAmount: "0", taxInvoiceNo: "010", taxInvoiceDate: "2026-12-01" },
      { ppnAmount: "Isi PPN sesuai faktur pajaknya." },
    ],
  ])("%j", (form, want) => {
    expect(taxErrors(form, today)).toEqual(want)
  })

  it("sends blanks as absent", () => {
    expect(taxInput({ ppnAmount: "", taxInvoiceNo: " ", taxInvoiceDate: "" })).toEqual({
      ppnAmount: "0",
    })
    expect(
      taxInput({ ppnAmount: "11", taxInvoiceNo: "010", taxInvoiceDate: "2026-12-01" }),
    ).toEqual({
      ppnAmount: "11",
      taxInvoiceNo: "010",
      taxInvoiceDate: "2026-12-01",
    })
  })
})
