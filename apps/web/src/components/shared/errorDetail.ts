import { ApiError } from "@/lib/api-client"

export type ErrorCopy = { message: string; detail: string | null }

const GENERIC = "Halaman tidak dapat dimuat. Coba muat ulang atau hubungi administrator."
const SERVER = "Server sedang mengalami gangguan. Coba lagi dalam beberapa saat."

// Hide raw 5xx text, keep 4xx detail.
export function errorCopy(err: unknown, dev: boolean): ErrorCopy {
  if (err instanceof ApiError) {
    if (err.status >= 500) return { message: SERVER, detail: null }
    const msg = err.message.trim()
    return { message: GENERIC, detail: msg || null }
  }
  if (!dev) return { message: GENERIC, detail: null }
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : null
  return { message: GENERIC, detail: raw?.trim() || null }
}
