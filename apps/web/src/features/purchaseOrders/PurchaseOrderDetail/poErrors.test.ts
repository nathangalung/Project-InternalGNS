import { describe, expect, it } from "vitest"
import { ApiError } from "@/lib/api-client"
import { isVersionConflict } from "@/lib/errors"
import { problem } from "@/test/problem"
import type { PoCompletenessIssue, PoIncompleteProblem } from "@/types/api"
import {
  completenessIssues,
  isPoLockRefusal,
  PO_CONFLICT_MESSAGE,
  PO_LOCKED_CODE,
  poErrorMessage,
} from "./poErrors"

describe("poErrorMessage", () => {
  it("translates the optimistic-lock 409", () => {
    const err = new ApiError(
      409,
      problem(409, {
        code: "version_conflict",
        detail: "Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.",
      }),
      "Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.",
    )
    expect(poErrorMessage(err, "x")).toBe(PO_CONFLICT_MESSAGE)
  })

  it("keeps the lock 409 prose", () => {
    const msg = "Nomor dan tanggal PO tidak dapat diubah setelah invoice dikirim."
    const body = problem(409, { detail: msg, code: "po_locked" })
    expect(poErrorMessage(new ApiError(409, body, msg), "x")).toBe(msg)
  })

  it("falls back for an empty message", () => {
    expect(poErrorMessage(new ApiError(500, null, ""), "Gagal.")).toBe("Gagal.")
  })
})

describe("classification of a 409", () => {
  const lockBody = problem(409, { detail: "Berkas PO tidak dapat diubah.", code: "po_locked" })
  const versionBody = problem(409, {
    detail: "Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.",
    code: "version_conflict",
  })
  it.each([
    ["lock with code", new ApiError(409, lockBody, "Berkas PO tidak dapat diubah."), true, false],
    ["stale version", new ApiError(409, versionBody, "x"), false, true],
    [
      "untagged 409 naming row_version",
      new ApiError(409, null, "row_version mismatch"),
      false,
      false,
    ],
    ["a 409 without code or version", new ApiError(409, null, "Konflik."), false, false],
    ["other code", new ApiError(409, problem(409, { code: "other" }), "Konflik."), false, false],
    ["a 422 with the lock code", new ApiError(422, lockBody, "x"), false, false],
    ["plain Error", new Error("row_version"), false, false],
  ] as const)("%s", (_, err, lock, version) => {
    expect(isPoLockRefusal(err)).toBe(lock)
    expect(isVersionConflict(err)).toBe(version)
  })

  it("names the server code", () => {
    expect(PO_LOCKED_CODE).toBe("po_locked")
  })
})

describe("completenessIssues", () => {
  const issues: PoCompletenessIssue[] = [
    {
      kind: "client",
      id: 4,
      name: "PT Samudra, Tbk",
      message: "Data klien PT Samudra, Tbk belum lengkap: Narahubung aktif",
      missing: [{ code: "contact_inactive", label: "Narahubung aktif" }],
    },
    {
      kind: "vendor",
      id: 3,
      name: "CV Bahari",
      message: "Data vendor CV Bahari belum lengkap: Telepon, Email, Link Toko atau Alamat",
      missing: [{ code: "vendor_reach", label: "Telepon, Email, Link Toko atau Alamat" }],
    },
    {
      kind: "shipping",
      id: 57,
      message: "Alamat pengiriman belum diisi",
      missing: [{ code: "shipping_address", label: "Alamat Pengiriman" }],
    },
  ]
  const gate = problem(422, { code: "po_incomplete", detail: "..." })
  const body: PoIncompleteProblem = { ...gate, issues }

  it("reads the gate's typed issues in server order", () => {
    const err = new ApiError(422, body, "...")
    expect(completenessIssues(err)).toEqual(issues)
  })

  it.each<[string, unknown]>([
    ["another 422", new ApiError(422, problem(422, { fields: { status: "x" } }), "x")],
    ["the code without issues", new ApiError(422, gate, "...")],
    ["the gate code on another status", new ApiError(409, body, "...")],
    ["no body", new ApiError(422, null, "x")],
    [
      "an empty issue list",
      new ApiError(422, { ...body, issues: [] } as PoIncompleteProblem, "..."),
    ],
    ["a plain Error", new Error("x")],
  ])("ignores %s", (_name, err) => {
    expect(completenessIssues(err)).toBeNull()
  })
})
