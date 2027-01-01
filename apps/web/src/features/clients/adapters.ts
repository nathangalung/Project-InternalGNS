import type { Client } from "@/features/quotations/Step1Client"
import type { ClientRow, ClientSearchHit } from "@/types/api"

// Initials, skipping a leading PT prefix.
export function getCompanyInitials(name: string): string {
  const parts = name
    .replace(/^PT\.?\s+/i, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return "?"
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

export function fromClientRow(c: ClientRow): Client & { contactId?: number } {
  return {
    id: String(c.id),
    name: c.name,
    contactName: c.contactName ?? "",
    country: c.countryCode,
    phone: c.contactPhone,
    email: c.contactEmail ?? c.email,
    npwp: c.npwp,
    tkuId: c.tkuId,
    address: c.address,
    contactId: c.contactId,
  }
}

export function fromClientHit(h: ClientSearchHit): Client & { contactId?: number } {
  return {
    id: String(h.companyId),
    name: h.companyName,
    contactName: h.contactName ?? "",
    country: h.companyCountry,
    phone: h.contactPhone,
    email: h.contactEmail ?? h.companyEmail,
    npwp: h.companyNpwp,
    tkuId: h.companyTku,
    address: h.companyAddress,
    contactId: h.contactId,
  }
}

export function dedupeByCompany(hits: ClientSearchHit[]): ClientSearchHit[] {
  const seen = new Set<number>()
  const out: ClientSearchHit[] = []
  for (const h of hits) {
    if (seen.has(h.companyId)) continue
    seen.add(h.companyId)
    out.push(h)
  }
  return out
}
