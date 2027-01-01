import { describe, expect, it } from "vitest"
import type { CashEntryRow } from "@/types/api"
import {
  cashFieldErrors,
  cashFormFromRow,
  cashInput,
  DIRECTION_LABEL,
  emptyCashForm,
} from "./entryForm"

const row: CashEntryRow = {
  id: 3,
  entryDate: "2026-09-15",
  direction: "out",
  category: "Sewa Kantor",
  amount: "4500000.00",
  description: "Sewa September",
  rowVersion: 2,
  createdAt: "2026-09-15T01:00:00Z",
  updatedAt: "2026-09-15T01:00:00Z",
  createdByName: "Diah",
  accountId: 2,
  accountName: "BCA",
  hasProof: false,
}

describe("form round trip", () => {
  it("starts blank on the given day", () => {
    expect(emptyCashForm("2026-10-07")).toEqual({
      accountId: null,
      entryDate: "2026-10-07",
      direction: "",
      category: "",
      amount: "",
      description: "",
    })
  })

  it("drops a whole amount's sen and keeps real sen", () => {
    expect(cashFormFromRow(row).amount).toBe("4500000")
    expect(cashFormFromRow({ ...row, amount: "4500000.50" }).amount).toBe("4500000.50")
  })

  it("trims what it sends", () => {
    expect(
      cashInput({ ...cashFormFromRow(row), category: " Sewa ", description: " Catatan " }),
    ).toEqual({
      accountId: 2,
      entryDate: "2026-09-15",
      direction: "out",
      category: "Sewa",
      amount: "4500000",
      description: "Catatan",
    })
  })

  it("leaves the first account to the server", () => {
    expect(cashInput(emptyCashForm("2026-10-07")).accountId).toBeUndefined()
  })

  it("labels both directions", () => {
    expect(DIRECTION_LABEL).toEqual({ in: "Masuk", out: "Keluar" })
  })
})

describe("cashFieldErrors", () => {
  const good = cashFormFromRow(row)
  it("passes a complete entry", () => {
    expect(cashFieldErrors(good, good.entryDate)).toEqual({})
  })

  it.each([
    ["entryDate", { entryDate: "" }, "Tanggal wajib diisi dengan format yang benar."],
    ["entryDate", { entryDate: "2999-01-01" }, "Tanggal tidak boleh setelah hari ini."],
    ["entryDate", { entryDate: "0002-01-01" }, "Tanggal terlalu lama. Cek tahunnya."],
    ["direction", { direction: "" as const }, "Pilih Masuk atau Keluar."],
    ["category", { category: "  " }, "Kategori wajib diisi."],
    ["category", { category: "a".repeat(61) }, "Kategori paling banyak 60 karakter."],
    ["amount", { amount: "" }, "Jumlah harus berupa angka lebih dari 0."],
    ["amount", { amount: "0.001" }, "Jumlah harus berupa angka lebih dari 0."],
    ["amount", { amount: "abc" }, "Jumlah harus berupa angka lebih dari 0."],
    ["description", { description: "" }, "Keterangan wajib diisi."],
    ["description", { description: "a".repeat(501) }, "Keterangan paling banyak 500 karakter."],
  ])("%s %j", (field, over, msg) => {
    expect(cashFieldErrors({ ...good, ...over }, good.entryDate)).toEqual({ [field]: msg })
  })
})
