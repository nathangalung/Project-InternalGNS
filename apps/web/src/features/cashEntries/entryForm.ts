import { moneyFromStored } from "@/lib/money-input"
import type { CashDirection, CashEntryInput, CashEntryRow } from "@/types/api"

// Direction names.
export const DIRECTION_LABEL: Record<CashDirection, string> = { in: "Masuk", out: "Keluar" }

// The entry form.
export type CashForm = {
  // Null is the first account
  accountId: number | null
  entryDate: string
  direction: CashDirection | ""
  category: string
  // Digits, a dot for sen
  amount: string
  description: string
}

// A blank form dated today.
export function emptyCashForm(today: string): CashForm {
  return {
    accountId: null,
    entryDate: today,
    direction: "",
    category: "",
    amount: "",
    description: "",
  }
}

// Stored entry, whole rupiah drop ",00".
export function cashFormFromRow(row: CashEntryRow): CashForm {
  return {
    accountId: row.accountId,
    entryDate: row.entryDate,
    direction: row.direction,
    category: row.category,
    amount: moneyFromStored(row.amount),
    description: row.description,
  }
}

// Body for the API.
export function cashInput(form: CashForm): CashEntryInput {
  return {
    accountId: form.accountId ?? undefined,
    entryDate: form.entryDate,
    direction: form.direction as CashDirection,
    category: form.category.trim(),
    amount: form.amount.trim(),
    description: form.description.trim(),
  }
}

export type CashFieldErrors = Partial<Record<keyof CashForm, string>>

const MAX_CATEGORY = 60
const MAX_DESCRIPTION = 500

// Mirrors the API's cashentries/validate.go.
export function cashFieldErrors(form: CashForm, today: string): CashFieldErrors {
  const out: CashFieldErrors = {}
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.entryDate)) {
    out.entryDate = "Tanggal wajib diisi dengan format yang benar."
  } else if (form.entryDate > today) {
    out.entryDate = "Tanggal tidak boleh setelah hari ini."
  } else if (form.entryDate < "2000") {
    out.entryDate = "Tanggal terlalu lama. Cek tahunnya."
  }
  if (form.direction === "") out.direction = "Pilih Masuk atau Keluar."
  const category = form.category.trim()
  if (category === "") out.category = "Kategori wajib diisi."
  else if ([...category].length > MAX_CATEGORY) {
    out.category = `Kategori paling banyak ${MAX_CATEGORY} karakter.`
  }
  const amount = Number(form.amount)
  if (form.amount.trim() === "" || !Number.isFinite(amount) || Math.round(amount * 100) <= 0) {
    out.amount = "Jumlah harus berupa angka lebih dari 0."
  }
  const description = form.description.trim()
  if (description === "") out.description = "Keterangan wajib diisi."
  else if ([...description].length > MAX_DESCRIPTION) {
    out.description = `Keterangan paling banyak ${MAX_DESCRIPTION} karakter.`
  }
  return out
}
