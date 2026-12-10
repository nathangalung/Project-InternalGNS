import type { CountryRow } from "@/types/api"

// Name or code, blank keeps the head.
export function matchCountries(
  countries: readonly CountryRow[],
  query: string,
  limit = 5,
): CountryRow[] {
  const q = query.trim().toLowerCase()
  return countries
    .filter((c) => !q || c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q))
    .slice(0, limit)
}
