import { describe, expect, it } from "vitest"
import type { CashEntryRow, CashEntryValues } from "@/types/api"
import {
  CASH_FILTERS,
  cashFieldErrors,
  cashFormFromRow,
  cashInput,
  cashParams,
  DIRECTION_LABEL,
  deletedSummary,
  emptyCashForm,
  historyChanges,
} from "./helpers"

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

describe("cashParams", () => {
  it("sends only what narrows", () => {
    expect(cashParams("", CASH_FILTERS)).toEqual({
      q: undefined,
      direction: undefined,
      category: undefined,
      dateFrom: undefined,
      dateTo: undefined,
    })
  })

  it("passes every filter and the page", () => {
    expect(
      cashParams(
        "bank",
        {
          direction: "in",
          category: "Modal",
          accountId: 2,
          dateFrom: "2026-09-01",
          dateTo: "2026-09-30",
        },
        { limit: 10, offset: 20 },
      ),
    ).toEqual({
      q: "bank",
      direction: "in",
      category: "Modal",
      accountId: 2,
      dateFrom: "2026-09-01",
      dateTo: "2026-09-30",
      limit: 10,
      offset: 20,
    })
  })
})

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

  it("drops a whole amount's sen and keeps real ones", () => {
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

describe("history", () => {
  const before: CashEntryValues = {
    entryDate: "2026-09-15",
    direction: "out",
    category: "Sewa Kantor",
    amount: "4500000.00",
    description: "Sewa September",
  }

  it("lists only the fields an edit changed", () => {
    const after = { ...before, amount: "5000000.00", direction: "in" as const }
    expect(historyChanges({ before, after })).toEqual([
      "Jenis: Keluar menjadi Masuk",
      "Jumlah: Rp4.500.000 menjadi Rp5.000.000",
    ])
    expect(historyChanges({ before, after: { ...before, entryDate: "2026-09-16" } })).toEqual([
      "Tanggal: 15 Sep 2026 menjadi 16 Sep 2026",
    ])
    expect(historyChanges({ before, after: { ...before, category: "Gudang" } })).toEqual([
      "Kategori: Sewa Kantor menjadi Gudang",
    ])
    // Rows from before accounts have none.
    expect(historyChanges({ before, after: { ...before, accountName: "BCA" } })).toEqual([
      "Rekening: - menjadi BCA",
    ])
  })

  it("has nothing to compare on create or delete", () => {
    expect(historyChanges({ after: before })).toEqual([])
    expect(historyChanges({ before })).toEqual([])
  })

  it("sums up a deleted entry", () => {
    expect(deletedSummary(before)).toBe("Keluar Rp4.500.000, Sewa Kantor")
    expect(deletedSummary(undefined)).toBe("")
  })
})
