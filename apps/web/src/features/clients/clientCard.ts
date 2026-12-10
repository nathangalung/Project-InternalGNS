import type { ClientInfo } from "@/features/quotations/types"
import { formatPhone } from "@/lib/format"
import type { ClientRow, ContactRow } from "@/types/api"

// One contact's own channels.
export type ContactChannels = { name?: string; email?: string; phone?: string }

// Contact fields only from the document's contact.
export function clientCardInfo(
  base: ClientInfo,
  client: ClientRow | undefined,
  contact: ContactChannels | undefined,
): ClientInfo {
  return {
    ...base,
    narahubung: base.narahubung ?? contact?.name,
    phone: contact?.phone,
    email: contact?.email,
    nomorTKU: client?.tkuId,
    npwp: client?.npwp,
    lokasi: client?.address,
    country: client?.countryCode,
  }
}

// The chosen contact, if listed.
export function pickedContact(
  contacts: ContactRow[] | undefined,
  contactId: number | undefined,
): ContactChannels | undefined {
  const c = contactId === undefined ? undefined : contacts?.find((r) => r.id === contactId)
  return c ? { name: c.name, email: c.email, phone: formatPhone(c.dialCode, c.phone) } : undefined
}

// Read by id, so deactivated still shows.
export function documentContact(d: {
  contactId?: number
  contactEmail?: string
  contactPhone?: string
  contactDialCode?: string
}): ContactChannels | undefined {
  return d.contactId === undefined
    ? undefined
    : { email: d.contactEmail, phone: formatPhone(d.contactDialCode, d.contactPhone) }
}
