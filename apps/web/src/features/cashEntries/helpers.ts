import { formatDate, formatRupiah } from "@/lib/format"
import { moneyFromStored } from "@/lib/money-input"
import type {
  CashDirection,
  CashEntryInput,
  CashEntryRow,
  CashEntryValues,
  CashHistoryAction,
  CashHistoryEntry,
} from "@/types/api"
import type { CashEntryParams } from "./api"

// Direction names.
export const DIRECTION_LABEL: Record<CashDirection, string> = { in: "Masuk", out: "Keluar" }

export type DirectionFilter = CashDirection | "all"

// List filters.
export type CashFilterValues = {
  direction: DirectionFilter
  category: string
  accountId: number | null
  dateFrom: string
  dateTo: string
}

// Filters with nothing applied.
export const CASH_FILTERS: CashFilterValues = {
  direction: "all",
  category: "",
  accountId: null,
  dateFrom: "",
  dateTo: "",
}

// List query from screen state.
export function cashParams(
  search: string,
  f: CashFilterValues,
  page?: { limit: number; offset: number },
): CashEntryParams {
  return {
    q: search || undefined,
    direction: f.direction === "all" ? undefined : f.direction,
    category: f.category || undefined,
    accountId: f.accountId ?? undefined,
    dateFrom: f.dateFrom || undefined,
    dateTo: f.dateTo || undefined,
    ...page,
  }
}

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

// History action names.
export const HISTORY_ACTION_LABEL: Record<CashHistoryAction, string> = {
  create: "Dibuat",
  update: "Diubah",
  delete: "Dihapus",
}

// Fields in form order.
const HISTORY_FIELDS: [keyof CashEntryValues, string][] = [
  ["entryDate", "Tanggal"],
  ["direction", "Jenis"],
  ["accountName", "Rekening"],
  ["category", "Kategori"],
  ["amount", "Jumlah"],
  ["description", "Keterangan"],
]

// One field as the user reads it.
function shownValue(key: keyof CashEntryValues, v: CashEntryValues): string {
  if (key === "amount") return formatRupiah(v.amount)
  if (key === "direction") return DIRECTION_LABEL[v.direction] ?? v.direction
  if (key === "entryDate") return formatDate(v.entryDate)
  return v[key] ?? "-"
}

// What an edit changed, field by field.
export function historyChanges(e: Pick<CashHistoryEntry, "before" | "after">): string[] {
  const { before, after } = e
  if (!before || !after) return []
  return HISTORY_FIELDS.filter(([k]) => before[k] !== after[k]).map(
    ([k, label]) => `${label}: ${shownValue(k, before)} menjadi ${shownValue(k, after)}`,
  )
}

// A deleted entry in one line.
export function deletedSummary(v: CashEntryValues | undefined): string {
  if (!v) return ""
  return `${DIRECTION_LABEL[v.direction] ?? v.direction} ${formatRupiah(v.amount)}, ${v.category}`
}
