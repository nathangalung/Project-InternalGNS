import { formatDate } from "@/lib/format"
import { moneyFromStored } from "@/lib/money-input"
import type { BankAccountInput, BankAccountRow } from "@/types/api"

export type AccountForm = {
  name: string
  accountNo: string
  openingBalance: string
  openingDate: string
  isActive: boolean
}

export type AccountErrors = Partial<Record<keyof AccountForm, string>>

export function accountForm(row: BankAccountRow | undefined, today: string): AccountForm {
  if (!row) {
    return { name: "", accountNo: "", openingBalance: "", openingDate: today, isActive: true }
  }
  return {
    name: row.name,
    accountNo: row.accountNo ?? "",
    openingBalance: moneyFromStored(row.openingBalance),
    openingDate: row.openingDate,
    isActive: row.isActive,
  }
}

export function accountErrors(form: AccountForm): AccountErrors {
  const out: AccountErrors = {}
  if (!form.name.trim()) out.name = "Nama rekening wajib diisi."
  if (!form.openingDate) out.openingDate = "Tanggal saldo awal wajib diisi."
  else if (form.openingDate < "2000") out.openingDate = "Tanggal terlalu lama. Cek tahunnya."
  return out
}

export function accountInput(form: AccountForm): BankAccountInput {
  return {
    name: form.name.trim(),
    accountNo: form.accountNo.trim() || undefined,
    openingBalance: form.openingBalance || "0",
    openingDate: form.openingDate,
    isActive: form.isActive,
  }
}

// Entries before opening day never count.
export function beforeOpening(account: BankAccountRow | undefined, date: string): string {
  if (!account || !date || date >= account.openingDate) return ""
  return `Saldo ${account.name} dihitung mulai ${formatDate(account.openingDate)}, jadi catatan tanggal ini tidak mengubah saldonya.`
}
