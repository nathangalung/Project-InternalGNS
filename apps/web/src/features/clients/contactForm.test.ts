import { describe, expect, it } from "vitest"
import { ApiError } from "@/lib/api-client"
import { contactEmailError, contactUpdateBody } from "./contactForm"

describe("contactUpdateBody", () => {
  it("sends blank email and title as empty strings so they clear", () => {
    // Omitted keys keep stored values.
    const body = contactUpdateBody({ name: " Budi ", phone: "", email: "  ", title: "" }, "IDN")
    expect(body).toEqual({
      name: "Budi",
      phone: undefined,
      email: "",
      title: "",
      countryCode: "IDN",
    })
    expect("email" in body && "title" in body).toBe(true)
  })

  it("trims filled values and keeps the country", () => {
    expect(
      contactUpdateBody(
        { name: "Sari", phone: " 0812 ", email: " sari@a.co ", title: " Manajer " },
        "SGP",
      ),
    ).toEqual({
      name: "Sari",
      phone: "0812",
      email: "sari@a.co",
      title: "Manajer",
      countryCode: "SGP",
    })
  })
})

describe("contactEmailError", () => {
  const taken = "Email ini sudah dipakai kontak aktif lain, di klien ini atau klien lain."
  const problem = (fields: Record<string, string>) => ({
    type: "about:blank",
    title: "Unprocessable Entity",
    status: 422,
    fields,
  })
  it.each<[string, unknown, string | undefined]>([
    ["taken email", new ApiError(422, problem({ email: taken }), taken), taken],
    ["blank email message", new ApiError(422, problem({ email: "  " }), "x"), undefined],
    ["another field", new ApiError(422, problem({ phone: "x" }), "x"), undefined],
    ["no body", new ApiError(422, null, "x"), undefined],
    ["a conflict", new ApiError(409, problem({ email: taken }), taken), undefined],
    ["not an api error", new Error(taken), undefined],
  ])("%s", (_name, err, want) => {
    expect(contactEmailError(err)).toBe(want)
  })
})
