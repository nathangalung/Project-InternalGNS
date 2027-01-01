import { describe, expect, it } from "vitest"
import type { ClientRow, ContactRow } from "@/types/api"
import { clientCardFields, documentContact, pickedContact } from "./clientCard"

const client: ClientRow = {
  id: 7,
  number: "0007",
  name: "PT Samudra",
  npwp: "0123456789012345",
  address: "Jl. Pelabuhan Raya No. 12",
  email: "kantor@samudra.co.id",
  countryCode: "IDN",
  tkuId: "0123456789012345000000",
  isActive: true,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  contactId: 1,
  contactName: "Budi",
  contactEmail: "budi@samudra.co.id",
  contactPhone: "81200000001",
  totalPurchase: "0",
  quotationCount: 0,
}

const contact = (id: number, over: Partial<ContactRow> = {}): ContactRow => ({
  id,
  companyId: 7,
  name: `Kontak ${id}`,
  countryCode: "IDN",
  dialCode: "+62",
  isActive: true,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  ...over,
})

const legal = {
  tkuId: "0123456789012345000000",
  npwp: "0123456789012345",
  address: "Jl. Pelabuhan Raya No. 12",
  country: "IDN",
}

describe("clientCardFields", () => {
  it.each([
    {
      name: "the chosen contact gives name, phone and email",
      base: { referenceNumber: "REF-9" },
      picked: { name: "Sari", phone: "81299999999", email: "sari@samudra.co.id" },
      want: {
        referenceNumber: "REF-9",
        contactName: "Sari",
        phone: "81299999999",
        email: "sari@samudra.co.id",
      },
    },
    {
      name: "a contact without email never shows the company email",
      base: { contactName: "Sari" },
      picked: { phone: "81299999999" },
      want: { contactName: "Sari", phone: "81299999999", email: undefined },
    },
    {
      name: "no chosen contact shows none, never the client's first contact",
      base: {},
      picked: undefined,
      want: { contactName: undefined, phone: undefined, email: undefined },
    },
    {
      name: "the payload name wins over the contact row",
      base: { contactName: "Sari Lama" },
      picked: { name: "Sari Baru", email: "sari@samudra.co.id" },
      want: { contactName: "Sari Lama", phone: undefined, email: "sari@samudra.co.id" },
    },
  ])("$name", ({ base, picked, want }) => {
    expect(clientCardFields(base, client, picked)).toEqual({ ...want, ...legal })
  })

  it("keeps the payload while the client is still loading", () => {
    expect(clientCardFields({ contactName: "Sari" }, undefined, undefined)).toEqual({
      contactName: "Sari",
      phone: undefined,
      email: undefined,
      tkuId: undefined,
      npwp: undefined,
      address: undefined,
      country: undefined,
    })
  })
})

describe("pickedContact", () => {
  const list = [contact(1, { email: "a@x.id" }), contact(2, { phone: "81299999999" })]

  it.each([
    { name: "finds the chosen id", id: 2, want: { name: "Kontak 2", phone: "+62 81299999999" } },
    { name: "no id is no contact", id: undefined, want: undefined },
    { name: "an unlisted id is no contact", id: 5, want: undefined },
  ])("$name", ({ id, want }) => {
    expect(pickedContact(list, id)).toEqual(want)
  })
})

describe("documentContact", () => {
  it.each([
    {
      name: "a stored contact gives its channels",
      d: { contactId: 4, contactEmail: "sari@samudra.co.id", contactPhone: "81299999999" },
      want: { email: "sari@samudra.co.id", phone: "81299999999" },
    },
    {
      name: "the dial code goes before the phone",
      d: { contactId: 4, contactPhone: "081299999999", contactDialCode: "+65" },
      want: { email: undefined, phone: "+65 81299999999" },
    },
    { name: "no stored contact is none", d: { contactEmail: "x@y.id" }, want: undefined },
  ])("$name", ({ d, want }) => {
    expect(documentContact(d)).toEqual(want)
  })
})
