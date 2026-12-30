import { describe, expect, it } from "vitest"
import { fileNameFromKey, previewKind } from "./file-preview"

describe("previewKind", () => {
  it.each([
    ["scan.pdf", "pdf"],
    ["SCAN.PDF", "pdf"],
    ["foto.png", "image"],
    ["foto.jpg", "image"],
    ["foto.JPEG", "image"],
    ["foto.webp", "image"],
    ["po.xlsx", "none"],
    ["po.xls", "none"],
    ["berkas", "none"],
    ["arsip.pdf.zip", "none"],
    ["", "none"],
    [undefined, "none"],
  ] as const)("reads %s as %s", (name, kind) => {
    expect(previewKind(name)).toBe(kind)
  })
})

describe("fileNameFromKey", () => {
  it.each<[string | undefined, string]>([
    ["invoices/12/1700000000-receipt.pdf", "receipt.pdf"],
    ["invoices/12/payment/1700000000-bukti-bayar.pdf", "bukti-bayar.pdf"],
    ["plain.pdf", "plain.pdf"],
    [undefined, ""],
  ])("%s", (key, want) => {
    expect(fileNameFromKey(key)).toBe(want)
  })
})
