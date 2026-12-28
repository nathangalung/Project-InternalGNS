// Rupiah typed the Indonesian way.

// Trailing comma kept so sen can follow.
export function moneyTyped(raw: string): string {
  // English sheets paste "1250000.50".
  const text = /^\D*\d{4,}\.\d{1,2}$/.test(raw) ? raw.replace(".", ",") : raw
  const [whole, ...rest] = text.replace(/[^\d,]/g, "").split(",")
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
