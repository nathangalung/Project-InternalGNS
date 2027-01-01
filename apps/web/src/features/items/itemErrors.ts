import { ApiError } from "@/lib/api-client"
import { errorMessage } from "@/lib/errors"
import type { ItemImpaHolder, ItemImpaTakenProblem } from "@/types/api"

// Taken IMPA code is 422 on impaCode.
export const ITEM_FIELDS = ["name", "impaCode", "defaultUnitId", "kind"] as const
export type ItemField = (typeof ITEM_FIELDS)[number]

// A problem-body field error.
export function apiFieldError(err: unknown, key: string): string | undefined {
  if (!(err instanceof ApiError)) return undefined
  const v = err.body?.fields?.[key]?.trim()
  return v ? v : undefined
}

// Taken IMPA code problem.
export const IMPA_TAKEN_CODE = "impa_taken"

// Holder of a taken code, else null.
export function impaTakenHolder(err: unknown): ItemImpaHolder | null {
  if (!(err instanceof ApiError) || err.status !== 422) return null
  const body: Partial<ItemImpaTakenProblem> | null = err.body
  if (body?.code !== IMPA_TAKEN_CODE) return null
  return body.impaHolder ?? null
}

export type AddVendorError = { field?: string; form?: string }

// Vendor errors go under the picker.
export function addVendorError(err: unknown): AddVendorError {
  const field = apiFieldError(err, "vendorId")
  if (field) return { field }
  if (err instanceof ApiError && err.status === 404) {
    return { field: "Vendor tidak ditemukan. Pilih vendor lain." }
  }
  return { form: errorMessage(err, "Gagal menambah vendor.") }
}

// Bad address goes under the link input.
export function storeLinkError(err: unknown): AddVendorError {
  const field = apiFieldError(err, "productUrl")
  if (field) return { field }
  const vendor = apiFieldError(err, "vendorId")
  if (vendor) return { form: vendor }
  if (err instanceof ApiError && err.status === 404) return { form: "Vendor tidak ditemukan." }
  return { form: errorMessage(err, "Gagal menyimpan link produk.") }
}
