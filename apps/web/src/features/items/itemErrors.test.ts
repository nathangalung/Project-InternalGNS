import { describe, expect, it } from "vitest"
import { ApiError } from "@/lib/api-client"
import { problem } from "@/test/problem"
import type { ItemImpaHolder, ItemImpaTakenProblem, ProblemDetail } from "@/types/api"
import {
  addVendorError,
  apiFieldError,
  IMPA_TAKEN_CODE,
  impaTakenHolder,
  storeLinkError,
} from "./itemErrors"

describe("apiFieldError", () => {
  const inactive = "Vendor sudah nonaktif. Aktifkan vendor itu atau pilih vendor lain."

  it.each([
    [
      "field of a 422",
      new ApiError(422, problem(422, { fields: { vendorId: inactive } }), inactive),
      inactive,
    ],
    ["other field", new ApiError(422, problem(422, { fields: { name: "x" } }), "x"), undefined],
    ["blank value", new ApiError(422, problem(422, { fields: { vendorId: "  " } }), ""), undefined],
    ["no body", new ApiError(500, null, "boom"), undefined],
    ["plain error", new Error("x"), undefined],
  ])("%s", (_name, err, want) => {
    expect(apiFieldError(err, "vendorId")).toBe(want)
  })
})

describe("addVendorError", () => {
  it("puts an inactive vendor on the field", () => {
    const msg = "Vendor sudah nonaktif."
    expect(
      addVendorError(new ApiError(422, problem(422, { fields: { vendorId: msg } }), msg)),
    ).toEqual({
      field: msg,
    })
  })

  it("puts an unknown vendor on the field", () => {
    expect(
      addVendorError(
        new ApiError(404, problem(404, { detail: "vendor not found" }), "vendor not found"),
      ),
    ).toEqual({ field: "Vendor tidak ditemukan. Pilih vendor lain." })
  })

  it.each([
    [
      "api detail",
      new ApiError(409, problem(409, { detail: "Sudah terkait." }), "Sudah terkait."),
      "Sudah terkait.",
    ],
    ["empty message", new ApiError(500, null, ""), "Gagal menambah vendor."],
    ["network failure", new TypeError("Failed to fetch"), "Gagal menambah vendor."],
    ["unknown value", "nope", "Gagal menambah vendor."],
  ])("form error: %s", (_name, err, want) => {
    expect(addVendorError(err)).toEqual({ form: want })
  })
})

describe("storeLinkError", () => {
  it("puts a refused link under its input", () => {
    const msg = "Link produk harus diawali http:// atau https://."
    expect(
      storeLinkError(new ApiError(422, problem(422, { fields: { productUrl: msg } }), msg)),
    ).toEqual({ field: msg })
  })

  it.each([
    [
      "inactive vendor",
      new ApiError(
        422,
        problem(422, { fields: { vendorId: "Vendor sudah nonaktif." } }),
        "Vendor sudah nonaktif.",
      ),
      "Vendor sudah nonaktif.",
    ],
    [
      "unknown vendor",
      new ApiError(404, problem(404, { detail: "vendor not found" }), "vendor not found"),
      "Vendor tidak ditemukan.",
    ],
    [
      "api detail",
      new ApiError(403, problem(403, { detail: "Akses ditolak." }), "Akses ditolak."),
      "Akses ditolak.",
    ],
    ["empty message", new ApiError(403, null, ""), "Gagal menyimpan link produk."],
    [
      "server fault",
      new ApiError(500, null, "internal server error"),
      "Gagal menyimpan link produk.",
    ],
    ["unknown value", "nope", "Gagal menyimpan link produk."],
  ])("form error: %s", (_name, err, want) => {
    expect(storeLinkError(err)).toEqual({ form: want })
  })
})

describe("impaTakenHolder", () => {
  const holder: ItemImpaHolder = { id: 7, name: "Baut Baja", impaCode: "330212" }
  const fields = { impaCode: "Kode IMPA ini sudah dipakai produk aktif lain." }
  const taken = problem(422, { fields, code: IMPA_TAKEN_CODE })
  const held = (body: ProblemDetail): ItemImpaTakenProblem => ({ ...body, impaHolder: holder })

  it.each<[string, unknown, ItemImpaHolder | null]>([
    ["the taken code with its holder", new ApiError(422, held(taken), ""), holder],
    ["the taken code without a holder", new ApiError(422, taken, ""), null],
    ["another 422", new ApiError(422, held(problem(422, { fields })), ""), null],
    ["another status", new ApiError(409, held(problem(409, { code: IMPA_TAKEN_CODE })), ""), null],
    ["no body", new ApiError(422, null, ""), null],
    ["a network error", new TypeError("Failed to fetch"), null],
  ])("%s", (_name, err, want) => {
    expect(impaTakenHolder(err)).toEqual(want)
  })
})
