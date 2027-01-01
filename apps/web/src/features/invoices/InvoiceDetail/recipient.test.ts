import { describe, expect, it } from "vitest"
import type { InvoiceDetail } from "@/types/api"
import { COMPANY_RECIPIENT, clientCardOf, recipientChoice, recipientInput } from "./recipient"

describe("clientCardOf", () => {
  it("fills the card from the invoice payload", () => {
    const inv = {
      contactName: "Budi",
      contactPhone: "0812",
      contactEmail: "budi@klien.co.id",
      companyEmail: "ops@klien.co.id",
      companyTkuId: "0012345678901234000000",
      companyNpwp: "0012345678901234",
      companyAddress: "Jl. Pelabuhan 1",
      companyCountryCode: "IDN",
      clientRefNo: "PO-KLIEN-7",
    } as InvoiceDetail
    expect(clientCardOf(inv)).toEqual({
      contactName: "Budi",
      phone: "0812",
      email: "budi@klien.co.id",
      tkuId: "0012345678901234000000",
      npwp: "0012345678901234",
      address: "Jl. Pelabuhan 1",
      referenceNumber: "PO-KLIEN-7",
      country: "IDN",
    })
  })

  it("names the company when it is billed", () => {
    const clientCard = clientCardOf({
      billToCompany: true,
      contactEmail: "ops@klien.co.id",
      companyEmail: "ops@klien.co.id",
    } as InvoiceDetail)
    expect([clientCard.contactName, clientCard.email]).toEqual([
      COMPANY_RECIPIENT,
      "ops@klien.co.id",
    ])
  })

  it("never borrows the company email without a recipient", () => {
    const clientCard = clientCardOf({ companyEmail: "ops@klien.co.id" } as InvoiceDetail)
    expect([clientCard.contactName, clientCard.email]).toEqual([undefined, undefined])
  })
})

describe("recipient choice", () => {
  it.each<[Partial<InvoiceDetail>, ReturnType<typeof recipientChoice>]>([
    [{ billToCompany: true }, "company"],
    [{ billToCompany: false, contactId: 7 }, 7],
    [{ billToCompany: false }, undefined],
  ])("reads %o", (inv, want) => {
    expect(recipientChoice(inv as InvoiceDetail)).toBe(want)
  })

  it("sends the company or the contact, never both", () => {
    expect(recipientInput("company")).toEqual({ billToCompany: true })
    expect(recipientInput(7)).toEqual({ contactId: 7, billToCompany: false })
  })
})
