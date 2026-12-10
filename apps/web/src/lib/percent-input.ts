// Percent typed Indonesian style, 0 to 100.

// Same words as the API refusal.
export const PERCENT_ERROR = "Diskon harus berupa angka antara 0 dan 100."

export type PercentParse = { value: string | null } | { error: string }

// Blank is no value, else validated.
export function parsePercent(text: string): PercentParse {
  const t = text.trim().replace(/\s*%$/, "")
  if (t === "") return { value: null }
  const m = /^(\d{1,3})(?:[.,](\d{0,2}))?$/.exec(t)
  if (!m) return { error: PERCENT_ERROR }
  const n = Number(`${m[1]}.${m[2] || "0"}`)
  if (n > 100) return { error: PERCENT_ERROR }
  return { value: String(n) }
}

// No discount shows empty.
export function percentShown(pct: number): string {
  return pct > 0 ? String(pct).replace(".", ",") : ""
}
