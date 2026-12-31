import { describe, expect, it } from "vitest"
import type { BankAccountRow, PaymentRow } from "@/types/api"
import {
  accountErrors,
  accountForm,
  accountInput,
  type Bill,
  beforeOpening,
  billParams,
  invoicePayment,
  lateText,
  leftAfter,
  monthRange,
  OPENING_FORM,
  openingErrors,
  openingInput,
  type PaymentForm,
  paymentErrors,
  paymentForm,
  purchasePayment,
  remaining,
  taxErrors,
  taxForm,
  taxInput,
  withPph,
} from "./helpers"
import { BILL_FILTERS } from "./list-search"

const today = "2026-12-30"
const page = { limit: 10, offset: 0 }
const invoice: Bill = {
  side: "receivables",
  id: 4,
  no: "INV-1",
  party: "PT Samudra",
  due: "1110000.50",
  rowVersion: 2,
  since: "2026-12-10",
}
const nota: Bill = { ...invoice, side: "payables", no: "PB-1", since: undefined }

describe("billParams", () => {
  it("asks for what is open by default", () => {
    expect(billParams("", BILL_FILTERS, null, page)).toEqual({
      state: "unpaid,partial,over",
      ...page,
    })
  })

  it("passes the rest", () => {
    const sort = { key: "no", dir: "desc" } as const
    expect(billParams("a", { state: "paid", late: true }, sort, page)).toEqual({
      q: "a",
      state: "paid",
      late: 1,
      sortBy: "no",
      sortDir: "desc",
      ...page,
    })
    expect(billParams("", { state: "all", late: false }, null, page).state).toBeUndefined()
  })
})

describe("remaining", () => {
  const row = (direction: string, amount: string, pphAmount = "0"): PaymentRow =>
    ({ direction, amount, pphAmount }) as PaymentRow

  it("counts money and withheld PPh of an invoice", () => {
    expect(remaining("receivables", "100.30", [row("in", "50.10"), row("in", "40", "10.20")])).toBe(
      "0.00",
    )
  })

  it("owes back only the client's money once cancelled", () => {
    const paid = [row("in", "90", "10")]
    expect(remaining("receivables", "100", paid)).toBe("0.00")
    expect(remaining("receivables", null, paid)).toBe("-90.00")
    expect(remaining("receivables", null, [...paid, row("out", "90")])).toBe("0.00")
  })

  it("goes below zero for an overpaid nota until it is refunded", () => {
    expect(remaining("payables", "0", [row("out", "100")])).toBe("-100.00")
    expect(remaining("payables", "0", [row("out", "100"), row("in", "100")])).toBe("0.00")
  })
})

describe("payment form", () => {
  const form = paymentForm(invoice, today)
  const sent = (f: PaymentForm) => {
    expect(paymentErrors(f, invoice, today, { required: false })).toEqual({})
    return invoicePayment(f, invoice)
  }

  it("starts with the whole rest", () => {
    expect(form).toMatchObject({ entryDate: today, amount: "1110000.50", accountId: null })
    expect(leftAfter(form, invoice)).toBe(0)
    expect(paymentForm({ ...nota, due: "-5000.00" }, today).amount).toBe("5000")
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
      nota,
      { entryDate: "2026-12-31" },
      { entryDate: "Tanggal pembayaran tidak boleh setelah hari ini." },
    ],
    [
      "before the invoice",
      invoice,
      { entryDate: "2026-12-09" },
      { entryDate: "Tanggal pembayaran tidak boleh sebelum tanggal invoice." },
    ],
    ["a DP before the nota", nota, { entryDate: "2026-12-09" }, {}],
    ["no amount", invoice, { amount: "" }, { amount: "Jumlah harus lebih dari 0." }],
    [
      "too much back",
      { ...nota, due: "-500" },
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
    expect(purchasePayment(form, nota)).toEqual({
      entryDate: today,
      amount: "1110000.50",
      direction: "out",
    })
    const back = purchasePayment({ ...form, accountId: 3, note: "Batal" }, { ...nota, due: "-10" })
    expect(back).toMatchObject({ direction: "in", accountId: 3, note: "Batal" })
  })
})

describe("faktur", () => {
  it("starts from what is stored", () => {
    expect(taxForm({ ppnAmount: "0.00" })).toEqual({ ppnAmount: "", fakturNo: "", fakturDate: "" })
    expect(taxForm({ ppnAmount: "11000.00", fakturNo: "010", fakturDate: "2026-12-01" })).toEqual({
      ppnAmount: "11000",
      fakturNo: "010",
      fakturDate: "2026-12-01",
    })
  })

  it.each([
    [{ ppnAmount: "", fakturNo: "", fakturDate: "" }, {}],
    [{ ppnAmount: "11", fakturNo: "010", fakturDate: "2026-12-01" }, {}],
    [
      { ppnAmount: "11", fakturNo: "010", fakturDate: "" },
      { fakturNo: "Isi nomor dan tanggal faktur pajak, atau kosongkan keduanya." },
    ],
    [
      { ppnAmount: "11", fakturNo: "010", fakturDate: "2026-12-31" },
      { fakturDate: "Tanggal faktur pajak tidak boleh setelah hari ini." },
    ],
    [
      { ppnAmount: "0", fakturNo: "010", fakturDate: "2026-12-01" },
      { ppnAmount: "Isi PPN sesuai faktur pajaknya." },
    ],
  ])("%j", (form, want) => {
    expect(taxErrors(form, today)).toEqual(want)
  })

  it("sends blanks as absent", () => {
    expect(taxInput({ ppnAmount: "", fakturNo: " ", fakturDate: "" })).toEqual({ ppnAmount: "0" })
    expect(taxInput({ ppnAmount: "11", fakturNo: "010", fakturDate: "2026-12-01" })).toEqual({
      ppnAmount: "11",
      fakturNo: "010",
      fakturDate: "2026-12-01",
    })
  })
})

describe("account form", () => {
  it("round-trips a stored account", () => {
    const row = {
      id: 1,
      name: "BCA",
      accountNo: "123",
      openingBalance: "500.00",
      openingDate: "2026-01-01",
      isActive: false,
      rowVersion: 0,
    }
    expect(accountInput(accountForm(row, today))).toEqual({
      name: "BCA",
      accountNo: "123",
      openingBalance: "500",
      openingDate: "2026-01-01",
      isActive: false,
    })
    expect(accountForm({ ...row, accountNo: undefined }, today).accountNo).toBe("")
  })

  it("needs a name and a day", () => {
    const blank = accountForm(undefined, today)
    expect(accountErrors(blank)).toEqual({ name: "Nama rekening wajib diisi." })
    expect(accountErrors({ ...blank, name: "Kas", openingDate: "" })).toEqual({
      openingDate: "Tanggal saldo awal wajib diisi.",
    })
    expect(accountErrors({ ...blank, name: "Kas", openingDate: "0002-01-01" })).toEqual({
      openingDate: "Tanggal terlalu lama. Cek tahunnya.",
    })
    expect(accountInput({ ...blank, name: " Kas " })).toEqual({
      name: "Kas",
      openingBalance: "0",
      openingDate: today,
      isActive: true,
    })
  })
})

it("warns about a day before the opening balance", () => {
  const row = { name: "BCA", openingDate: "2026-12-10" } as BankAccountRow
  expect(beforeOpening(row, "2026-12-09")).toBe(
    "Saldo BCA dihitung mulai 10 Des 2026, jadi catatan tanggal ini tidak mengubah saldonya.",
  )
  expect(beforeOpening(row, "2026-12-10")).toBe("")
  expect(beforeOpening(row, "")).toBe("")
  expect(beforeOpening(undefined, "2026-12-09")).toBe("")
})

it("names lateness", () => {
  expect(lateText(0)).toBe("")
  expect(lateText(3)).toBe("Terlambat 3 hari")
})

it("covers whole months", () => {
  expect(monthRange("2026-12-30")).toEqual({ from: "2026-12-01", to: "2026-12-31" })
  expect(monthRange("2028-02-05")).toEqual({ from: "2028-02-01", to: "2028-02-29" })
})

describe("old bill form", () => {
  const form = {
    clientId: "9",
    invoiceNo: " INV-00012/GNS/IX/2026 ",
    invoiceDate: "2026-09-10",
    dueDate: "",
    total: "1500000.50",
  }

  it("asks for everything but the due date", () => {
    expect(openingErrors(form, today)).toEqual({})
    expect(Object.keys(openingErrors(OPENING_FORM, today)).sort()).toEqual([
      "clientId",
      "invoiceDate",
      "invoiceNo",
      "total",
    ])
  })

  it("refuses a day out of order", () => {
    expect(openingErrors({ ...form, invoiceDate: "2026-12-31" }, today)).toHaveProperty(
      "invoiceDate",
    )
    expect(openingErrors({ ...form, dueDate: "2026-09-09" }, today)).toHaveProperty("dueDate")
    expect(openingErrors({ ...form, dueDate: "2026-09-10" }, today)).toEqual({})
  })

  it("sends a blank due date as absent", () => {
    expect(openingInput(form)).toEqual({
      clientId: 9,
      invoiceNo: "INV-00012/GNS/IX/2026",
      invoiceDate: "2026-09-10",
      total: "1500000.50",
    })
    expect(openingInput({ ...form, dueDate: "2026-10-01" }).dueDate).toBe("2026-10-01")
  })
})
