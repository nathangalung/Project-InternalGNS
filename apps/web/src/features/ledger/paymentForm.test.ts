import { describe, expect, it } from "vitest"
import type { Bill } from "./bills"
import {
  invoicePayment,
  leftAfter,
  type PaymentForm,
  paymentErrors,
  paymentForm,
  purchasePayment,
  withPph,
} from "./paymentForm"

const today = "2026-12-30"
const invoice: Bill = {
  side: "receivables",
  id: 4,
  no: "INV-1",
  party: "PT Samudra",
  due: "1110000.50",
  rowVersion: 2,
  since: "2026-12-10",
}
const purchase: Bill = { ...invoice, side: "payables", no: "PB-1", since: undefined }

describe("payment form", () => {
  const form = paymentForm(invoice, today)
  const sent = (f: PaymentForm) => {
    expect(paymentErrors(f, invoice, today, { required: false })).toEqual({})
    return invoicePayment(f, invoice)
  }

  it("starts with the whole rest", () => {
    expect(form).toMatchObject({ entryDate: today, amount: "1110000.50", accountId: null })
    expect(leftAfter(form, invoice)).toBe(0)
    expect(paymentForm({ ...purchase, due: "-5000.00" }, today).amount).toBe("5000")
  })

  it("lowers an untouched amount by the PPh", () => {
    const cut = withPph(form, invoice, "20000")
    expect(cut).toMatchObject({ amount: "1090000.50", pphAmount: "20000" })
    expect(withPph(cut, invoice, "")).toMatchObject({ amount: "1110000.50" })
    // PPh covers all that is left.
    expect(sent(withPph(form, invoice, "1110000.50"))).toMatchObject({ amount: "0" })
  })

  it("keeps an amount the user typed", () => {
    const typed: PaymentForm = { ...form, amount: "500000" }
    expect(withPph(typed, invoice, "20000").amount).toBe("500000")
    expect(withPph(form, invoice, "9999999999").amount).toBe("1110000.50")
  })

  it.each<[string, Bill, Partial<PaymentForm>, object]>([
    ["complete", invoice, {}, {}],
    ["no day", invoice, { entryDate: "" }, { entryDate: "Tanggal pembayaran wajib diisi." }],
    [
      "tomorrow",
      purchase,
      { entryDate: "2026-12-31" },
      { entryDate: "Tanggal pembayaran tidak boleh setelah hari ini." },
    ],
    [
      "before the invoice",
      invoice,
      { entryDate: "2026-12-09" },
      { entryDate: "Tanggal pembayaran tidak boleh sebelum tanggal invoice." },
    ],
    ["a down payment before the purchase", purchase, { entryDate: "2026-12-09" }, {}],
    ["no amount", invoice, { amount: "" }, { amount: "Jumlah harus lebih dari 0." }],
    [
      "too much back",
      { ...purchase, due: "-500" },
      { amount: "501" },
      { amount: "Jumlah melebihi uang yang harus dikembalikan vendor Rp500." },
    ],
    [
      "too much back to the client",
      { ...invoice, due: "-500" },
      { amount: "501" },
      { amount: "Jumlah melebihi uang yang harus dikembalikan ke klien Rp500." },
    ],
    ["PPh alone", invoice, { amount: "", pphAmount: "5" }, {}],
    [
      "too much",
      invoice,
      { pphAmount: "0.01" },
      { amount: "Jumlah melebihi sisa Rp1.110.000,50." },
    ],
    [
      "slip without PPh",
      invoice,
      { pphDocNo: "BP-1" },
      { pphAmount: "Isi jumlah PPh yang dipotong untuk bukti potong ini." },
    ],
  ])("%s", (_name, bill, over, want) => {
    expect(paymentErrors({ ...form, ...over }, bill, today, { required: false })).toEqual(want)
  })

  it("asks finance input for the proof", () => {
    expect(paymentErrors(form, invoice, today, { required: true })).toHaveProperty("proof")
    const file = new File(["x"], "b.pdf")
    expect(paymentErrors(form, invoice, today, { required: true, file })).toEqual({})
  })

  it("sends blanks as absent", () => {
    expect(invoicePayment(form, invoice)).toEqual({ entryDate: today, amount: "1110000.50" })
    expect(
      invoicePayment(
        { ...form, accountId: 3, pphAmount: "5", pphDocNo: " BP ", note: " DP " },
        invoice,
        "invoices/4/payment/a.pdf",
      ),
    ).toMatchObject({
      accountId: 3,
      pphAmount: "5",
      pphDocNo: "BP",
      note: "DP",
      paymentProofKey: "invoices/4/payment/a.pdf",
    })
  })

  it("sends money out when the client is refunded", () => {
    expect(invoicePayment(form, { due: "-10" }).direction).toBe("out")
    expect(invoicePayment(form, { due: "10" }).direction).toBeUndefined()
  })

  it("pays a vendor, or takes money back", () => {
    expect(purchasePayment(form, purchase)).toEqual({
      entryDate: today,
      amount: "1110000.50",
      direction: "out",
    })
    const back = purchasePayment(
      { ...form, accountId: 3, note: "Batal" },
      { ...purchase, due: "-10" },
    )
    expect(back).toMatchObject({ direction: "in", accountId: 3, note: "Batal" })
  })
})
