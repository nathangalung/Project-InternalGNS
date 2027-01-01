import { describe, expect, it } from "vitest"
import { ApiError } from "@/lib/api-client"
import { problem } from "@/test/problem"
import type { PurchaseOrderRow } from "@/types/api"
import {
  isPoFileLocked,
  PO_NUMBER_MISSING,
  PO_NUMBER_REQUIRED_MESSAGE,
  poClientEditable,
  poDetailsErrors,
  poEditLockReason,
  poNumberRequired,
  poRef,
  uploadRules,
} from "./poEditRules"

describe("isPoFileLocked", () => {
  it.each([
    ["PENDING", false],
    ["UPLOADED", false],
    ["ON_PROGRESS", false],
    ["DELIVERED", true],
    ["CANCELLED", true],
  ] as const)("%s -> %s", (status, locked) => {
    expect(isPoFileLocked(status)).toBe(locked)
  })
})

describe("poClientEditable", () => {
  // Reopened delivered PO reopens client too.
  it.each([
    ["PENDING", false, true],
    ["UPLOADED", false, true],
    ["ON_PROGRESS", false, true],
    ["DELIVERED", true, false],
    ["DELIVERED", false, true],
    ["CANCELLED", true, false],
  ] as const)("%s, lines locked %s -> %s", (status, linesLocked, editable) => {
    expect(poClientEditable({ status, linesLocked })).toBe(editable)
  })
})

describe("poEditLockReason", () => {
  it.each([
    ["PENDING", false, null],
    ["ON_PROGRESS", false, null],
    ["DELIVERED", false, null],
    [
      "DELIVERED",
      true,
      "PO yang sudah dikirim hanya bisa diubah jika invoicenya dibatalkan dan invoice pengganti belum diterbitkan.",
    ],
    ["CANCELLED", true, "PO yang dibatalkan tidak dapat diubah."],
    ["UPLOADED", true, "PO ini tidak dapat diubah."],
  ] as const)("%s, locked %s", (status, linesLocked, reason) => {
    expect(poEditLockReason({ status, linesLocked })).toBe(reason)
  })
})

describe("uploadRules", () => {
  it.each([
    // status, hasFile, detailsLocked -> fileLocked, needsFile, editable
    ["PENDING", false, false, false, true, true],
    ["PENDING", true, false, false, false, true],
    ["UPLOADED", true, false, false, false, true],
    ["ON_PROGRESS", false, false, false, true, true],
    // No file at work: details stay fixable
    ["DELIVERED", false, false, true, false, true],
    ["DELIVERED", true, false, true, false, true],
    ["DELIVERED", true, true, true, false, false],
    ["CANCELLED", false, false, true, false, true],
    ["CANCELLED", true, true, true, false, false],
    // An open file keeps the modal useful
    ["UPLOADED", true, true, false, false, true],
  ] as const)(
    "%s file=%s locked=%s",
    (status, hasFile, locked, fileLocked, needsFile, editable) => {
      expect(uploadRules(status, hasFile, locked)).toEqual({ fileLocked, needsFile, editable })
    },
  )
})

describe("PO number", () => {
  it("names a PO by its number, else by its quotation", () => {
    expect(poRef({ poNumber: "PO/KLIEN/7", quotationNo: "Q-00011/GNS/X/2026" })).toBe("PO/KLIEN/7")
    expect(poRef({ quotationNo: "Q-00011/GNS/X/2026" })).toBe("PO dari Q-00011/GNS/X/2026")
    expect(PO_NUMBER_MISSING).toBe("Belum ada No. PO")
  })

  // Mirrors fn_update_po_details.
  it.each<[PurchaseOrderRow["status"], boolean]>([
    ["PENDING", false],
    ["UPLOADED", false],
    ["ON_PROGRESS", true],
    ["DELIVERED", true],
    ["CANCELLED", false],
  ])("%s requires the number: %s", (status, want) => {
    expect(poNumberRequired(status)).toBe(want)
  })

  it("puts a details refusal on its fields", () => {
    const err = new ApiError(
      422,
      problem(422, {
        fields: {
          poNumber: PO_NUMBER_REQUIRED_MESSAGE,
          poDate: "Tanggal PO tidak valid. Pilih tanggal dari kalender.",
          other: "x",
        },
      }),
      "Unprocessable",
    )
    expect(poDetailsErrors(err)).toEqual({
      fields: {
        poNumber: PO_NUMBER_REQUIRED_MESSAGE,
        poDate: "Tanggal PO tidak valid. Pilih tanggal dari kalender.",
      },
      banner: "x",
    })
  })

  it.each<[string, unknown]>([
    ["a conflict", new ApiError(409, problem(409), "Conflict")],
    ["a plain error", new Error("boom")],
  ])("leaves %s to the toast", (_name, err) => {
    expect(poDetailsErrors(err)).toBeNull()
  })
})
