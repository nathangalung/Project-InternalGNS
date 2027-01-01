import { describe, expect, it } from "vitest"
import {
  OPENING_INVOICE_FORM,
  openingInvoiceErrors,
  openingInvoiceInput,
} from "./openingInvoiceForm"

const today = "2026-12-30"

describe("opening bill form", () => {
  const form = {
    clientId: "9",
    invoiceNo: " INV-00012/GNS/IX/2026 ",
    invoiceDate: "2026-09-10",
    dueDate: "",
    total: "1500000.50",
  }

  it("asks for everything but the due date", () => {
    expect(openingInvoiceErrors(form, today)).toEqual({})
    expect(Object.keys(openingInvoiceErrors(OPENING_INVOICE_FORM, today)).sort()).toEqual([
      "clientId",
      "invoiceDate",
      "invoiceNo",
      "total",
    ])
  })

  it("refuses a day out of order", () => {
    expect(openingInvoiceErrors({ ...form, invoiceDate: "2026-12-31" }, today)).toHaveProperty(
      "invoiceDate",
    )
    expect(openingInvoiceErrors({ ...form, dueDate: "2026-09-09" }, today)).toHaveProperty(
      "dueDate",
    )
    expect(openingInvoiceErrors({ ...form, dueDate: "2026-09-10" }, today)).toEqual({})
  })

  it("sends a blank due date as absent", () => {
    expect(openingInvoiceInput(form)).toEqual({
      clientId: 9,
      invoiceNo: "INV-00012/GNS/IX/2026",
      invoiceDate: "2026-09-10",
      total: "1500000.50",
    })
    expect(openingInvoiceInput({ ...form, dueDate: "2026-10-01" }).dueDate).toBe("2026-10-01")
  })
})
