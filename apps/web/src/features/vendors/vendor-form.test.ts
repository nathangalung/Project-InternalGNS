import { describe, expect, it } from "vitest"
import { ApiError } from "@/lib/api-client"
import { STORE_URL_ERROR, VENDOR_REACH_ERROR } from "@/lib/store-link"
import { EMAIL_ERROR, PHONE_ERROR } from "@/lib/validation"
import { problem } from "@/test/problem"
import { vendorFormErrors } from "./vendor-form"

function refused(fields: Record<string, string>) {
  return new ApiError(422, problem(422, { fields }), Object.values(fields).join(" "))
}

// Server keys onto form inputs.
describe("vendorFormErrors", () => {
  it("maps each field key", () => {
    const err = refused({
      name: "Nama wajib diisi.",
      contactName: "Terlalu panjang.",
      phone: PHONE_ERROR,
      email: EMAIL_ERROR,
      storeUrl: STORE_URL_ERROR,
      location: "Alamat terlalu panjang.",
    })
    expect(vendorFormErrors(err, "gagal")).toEqual({
      fields: {
        name: "Nama wajib diisi.",
        contactName: "Terlalu panjang.",
        phone: PHONE_ERROR,
        email: EMAIL_ERROR,
        storeUrl: STORE_URL_ERROR,
        location: "Alamat terlalu panjang.",
      },
      banner: null,
    })
  })

  it("folds the reach rule into a single message", () => {
    const err = refused({
      phone: VENDOR_REACH_ERROR,
      email: VENDOR_REACH_ERROR,
      storeUrl: VENDOR_REACH_ERROR,
      location: VENDOR_REACH_ERROR,
    })
    expect(vendorFormErrors(err, "gagal")).toEqual({
      fields: { reach: VENDOR_REACH_ERROR },
      banner: null,
    })
  })

  it("keeps a format error beside the reach rule", () => {
    const err = refused({ phone: VENDOR_REACH_ERROR, storeUrl: STORE_URL_ERROR })
    expect(vendorFormErrors(err, "gagal")).toEqual({
      fields: { reach: VENDOR_REACH_ERROR, storeUrl: STORE_URL_ERROR },
      banner: null,
    })
  })

  it("sends unknown keys to the banner", () => {
    expect(vendorFormErrors(refused({ name: "required", other: "Lain." }), "gagal")).toEqual({
      fields: { name: "required" },
      banner: "Lain.",
    })
  })

  it("falls back for non-field errors", () => {
    expect(vendorFormErrors(new ApiError(409, null, "Vendor error"), "gagal")).toEqual({
      fields: {},
      banner: "Vendor error",
    })
  })
})
