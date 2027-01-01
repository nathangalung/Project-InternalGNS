import { describe, expect, it } from "vitest"
import type { BankAccountRow } from "@/types/api"
import { accountErrors, accountForm, accountInput, beforeOpening } from "./accountForm"

const today = "2026-12-30"

describe("account form", () => {
  it("round-trips a stored account", () => {
    const row = {
      id: 1,
      name: "BCA",
      accountNo: "123",
      openingBalance: "500.00",
      openingDate: "2026-01-01",
      isActive: false,
      rowVersion: 0,
    }
    expect(accountInput(accountForm(row, today))).toEqual({
      name: "BCA",
      accountNo: "123",
      openingBalance: "500",
      openingDate: "2026-01-01",
      isActive: false,
    })
    expect(accountForm({ ...row, accountNo: undefined }, today).accountNo).toBe("")
  })

  it("needs a name and a day", () => {
    const blank = accountForm(undefined, today)
    expect(accountErrors(blank)).toEqual({ name: "Nama rekening wajib diisi." })
    expect(accountErrors({ ...blank, name: "Kas", openingDate: "" })).toEqual({
      openingDate: "Tanggal saldo awal wajib diisi.",
    })
    expect(accountErrors({ ...blank, name: "Kas", openingDate: "0002-01-01" })).toEqual({
      openingDate: "Tanggal terlalu lama. Cek tahunnya.",
    })
    expect(accountInput({ ...blank, name: " Kas " })).toEqual({
      name: "Kas",
      openingBalance: "0",
      openingDate: today,
      isActive: true,
    })
  })
})

it("warns about a day before the opening balance", () => {
  const row = { name: "BCA", openingDate: "2026-12-10" } as BankAccountRow
  expect(beforeOpening(row, "2026-12-09")).toBe(
    "Saldo BCA dihitung mulai 10 Des 2026, jadi catatan tanggal ini tidak mengubah saldonya.",
  )
  expect(beforeOpening(row, "2026-12-10")).toBe("")
  expect(beforeOpening(row, "")).toBe("")
  expect(beforeOpening(undefined, "2026-12-09")).toBe("")
})
