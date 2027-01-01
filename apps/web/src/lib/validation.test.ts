import { describe, expect, it } from "vitest"
import {
  ADDRESS_ERROR,
  CONTACT_REACH_ERROR,
  contactReachError,
  digitsOnly,
  EMAIL_ERROR,
  isValidAddress,
  isValidEmail,
  isValidPhone,
  NPWP_ERROR,
  optionalAddressError,
  optionalEmailError,
  optionalNpwpError,
  optionalPhoneError,
  optionalTkuError,
  PHONE_ERROR,
  phoneInput,
  TKU_ERROR,
} from "./validation"

type RuleCase = { input: string; valid: boolean; note?: string }

type RuleTable = {
  messages: { phone: string; email: string }
  phone: RuleCase[]
  email: RuleCase[]
}

// Glob, since the image lacks apps/api.
const tables = import.meta.glob<RuleTable>(
  "../../../api/internal/shared/validate/testdata/contact_rules.json",
  { eager: true, import: "default" },
)
const rules = Object.values(tables)[0]

describe("shared rule table", () => {
  it("is found", () => {
    expect(Object.keys(tables)).toHaveLength(1)
    expect(rules.phone.length).toBeGreaterThan(0)
    expect(rules.email.length).toBeGreaterThan(0)
  })

  it("carries the same messages", () => {
    expect(PHONE_ERROR).toBe(rules.messages.phone)
    expect(EMAIL_ERROR).toBe(rules.messages.email)
  })

  it.each(rules.phone)("phone $input -> $valid", ({ input, valid }) => {
    expect(isValidPhone(input)).toBe(valid)
  })

  it.each(rules.email)("email $input -> $valid", ({ input, valid }) => {
    expect(isValidEmail(input)).toBe(valid)
  })
})

describe("optionalPhoneError", () => {
  it.each<[string, string | null]>([
    ["", null],
    ["   ", null],
    ["812345678", null],
    [" 812345678901 ", null],
    ["0812345678901234", PHONE_ERROR],
    ["81234567", PHONE_ERROR],
  ])("%j -> %j", (s, want) => {
    expect(optionalPhoneError(s)).toBe(want)
  })
})

describe("optionalEmailError", () => {
  it.each<[string, string | null]>([
    ["", null],
    ["  ", null],
    ["budi@contoh.co.id", null],
    ["  budi@contoh.co.id  ", null],
    ["budi@contoh", EMAIL_ERROR],
    ["budi contoh@x.id", EMAIL_ERROR],
  ])("%j -> %j", (s, want) => {
    expect(optionalEmailError(s)).toBe(want)
  })
})

describe("isValidAddress", () => {
  it.each<[string, boolean]>([
    ["Jl. Pelabuhan No. 12, Jakarta Utara", true],
    ["  Jl. Pelabuhan No. 12, Jakarta  ", true],
    ["Jl. Ikan 5, Tuban", true],
    ["Jl. Ikan", false],
    ["12345678901234567890", false],
    ["", false],
  ])("%j -> %s", (s, ok) => {
    expect(isValidAddress(s)).toBe(ok)
  })
})

describe("optionalAddressError", () => {
  it.each<[string, string | null]>([
    ["", null],
    ["   ", null],
    ["Jl. Pelabuhan No. 12, Jakarta Utara", null],
    ["Jl. Ikan", ADDRESS_ERROR],
    ["12345678901234567890", ADDRESS_ERROR],
  ])("%j -> %j", (s, want) => {
    expect(optionalAddressError(s)).toBe(want)
  })

  it("names the rule in Indonesian", () => {
    expect(ADDRESS_ERROR).toBe("Alamat harus minimal 10 karakter dan mengandung huruf.")
  })
})

describe("digitsOnly", () => {
  it.each<[string, string]>([
    ["01.234.567.8-901.000", "012345678901000"],
    ["+62 812-3456", "628123456"],
    ["abc", ""],
  ])("%j -> %j", (s, want) => {
    expect(digitsOnly(s)).toBe(want)
  })
})

describe("phoneInput", () => {
  it.each<[string, string]>([
    ["+65 9123-4567", "+6591234567"],
    [" +62 812", "+62812"],
    ["0812+345", "0812345"],
    ["", ""],
  ])("%j -> %j", (s, want) => {
    expect(phoneInput(s)).toBe(want)
  })
})

describe("optionalTkuError", () => {
  const npwp = "01.234.567.89.012.345"
  it.each([
    ["", npwp, "IDN", null],
    ["0123456789012345000000", npwp, "IDN", null],
    ["0123.4567.8901.2345-000001", npwp, "", null],
    ["9999999999999999000000", npwp, "IDN", TKU_ERROR],
    ["0123456789012345", npwp, "IDN", TKU_ERROR],
    ["0123456789012345000000 pusat", npwp, "IDN", TKU_ERROR],
    ["-", npwp, "", TKU_ERROR],
    ["0123456789012345000000", "", "IDN", null],
    ["abc", "T08LL1234A", "SGP", null],
  ])("%j on %j for %j is %j", (tku, tin, country, want) => {
    expect(optionalTkuError(tku, tin, country)).toBe(want)
  })
})

describe("optionalNpwpError", () => {
  it.each([
    ["", "IDN", null],
    ["   ", "IDN", null],
    ["0123456789012345", "IDN", null],
    ["01.234.567.89.012.345", "IDN", null],
    ["01.234.567.8-901.000", "IDN", NPWP_ERROR],
    ["12345", "", NPWP_ERROR],
    ["NPWP0123456789012", "IDN", NPWP_ERROR],
    ["T08LL1234A", "SGP", null],
  ])("%j for %j is %j", (value, country, want) => {
    expect(optionalNpwpError(value, country)).toBe(want)
  })
})

describe("contactReachError", () => {
  it.each([
    { name: "email only", email: "a@b.id", phone: "", want: null },
    { name: "phone only", email: "", phone: "81234567890", want: null },
    { name: "both", email: "a@b.id", phone: "81234567890", want: null },
    { name: "neither", email: " ", phone: "", want: CONTACT_REACH_ERROR },
  ])("$name", ({ email, phone, want }) => {
    expect(contactReachError(email, phone)).toBe(want)
  })
})
