// Rupiah typed the Indonesian way.

// Trailing comma kept so sen can follow.
export function moneyTyped(raw: string): string {
  const [whole, ...rest] = raw.replace(/[^\d,]/g, "").split(",")
  const digits = whole.replace(/^0+(?=\d)/, "")
  if (rest.length === 0) return digits
  return `${digits || "0"}.${rest.join("").slice(0, 2)}`
}

// Value as the input shows.
export function moneyShown(value: string): string {
  const [whole, sen] = value.split(".")
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".")
  return sen === undefined ? grouped : `${grouped},${sen}`
}

// Whole rupiah drop their ",00".
export function moneyFromStored(stored: string | number | null | undefined): string {
  if (stored === null || stored === undefined) return ""
  return String(stored).replace(/\.00$/, "")
}
