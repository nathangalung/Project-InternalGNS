import { describe, expect, it } from "vitest"
import type { CashEntryValues } from "@/types/api"
import { deletedSummary, historyChanges } from "./entryHistory"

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
