import { fromClientRow } from "@/features/clients/adapters"
import type { ContactChannels } from "@/features/clients/clientCard"
import { clampPage, pageCount } from "@/lib/pagination"
import type { ClientRow } from "@/types/api"
import type { Client } from "./Step1Client"

export type PickClient = Client & { contactId?: number }

// Fetched when outside the picker page.
export function resolveClient(
  listed: PickClient[],
  selectedId: string,
  row: ClientRow | undefined,
): PickClient | undefined {
  if (!selectedId) return undefined
  const hit = listed.find((c) => c.id === selectedId)
  if (hit) return hit
  return row && String(row.id) === selectedId ? fromClientRow(row) : undefined
}

// Picker rows, selection kept visible.
export function visibleClients(
  sorted: PickClient[],
  selected: PickClient | undefined,
  limit: number,
): PickClient[] {
  const top = sorted.slice(0, limit)
  if (!selected || top.some((c) => c.id === selected.id)) return top
  return [selected, ...top.slice(0, limit - 1)]
}

// Show the quotation's contact, not first.
export function withContact(client: PickClient, contact: ContactChannels | undefined): PickClient {
  return {
    ...client,
    contactName: contact?.name ?? "",
    phone: contact?.phone,
    email: contact?.email,
  }
}

// A still listed pick survives refreshes.
export function defaultContact(
  contacts: { id: number }[],
  current: number | undefined,
  clientContactId: number | undefined,
): number | undefined {
  const ids = contacts.map((c) => c.id)
  if (current !== undefined && ids.includes(current)) return current
  if (clientContactId !== undefined && ids.includes(clientContactId)) return clientContactId
  return contacts[0]?.id ?? clientContactId
}

// Clients per picker page.
export const PICKER_PAGE_SIZE = 10

// Rows are 1-based, 0 when empty.
export function pickerWindow(total: number, page: number, size = PICKER_PAGE_SIZE) {
  const pages = pageCount(total, size)
  const current = clampPage(page, pages)
  const start = (current - 1) * size
  return {
    page: current,
    pages,
    start,
    from: total === 0 ? 0 : start + 1,
    to: Math.min(start + size, total),
  }
}

// A Ganti Klien choice.
export type ClientChange = {
  // What the document holds now
  from: { clientId: number; contactId?: number }
  clientId: number | undefined
  contactId: number | undefined
  contacts: { id: number; email?: string; phone?: string }[]
  contactsPending: boolean
  // A PO may keep its client.
  allowSame: boolean
}

// Nothing saves while contacts load.
export function clientChangeReady(c: ClientChange): boolean {
  if (c.clientId === undefined || c.contactsPending) return false
  const same = c.clientId === c.from.clientId
  if (same && (!c.allowSame || c.contactId === c.from.contactId)) return false
  if (c.contacts.length === 0) return c.contactId === undefined
  const picked = c.contacts.find((k) => k.id === c.contactId)
  return picked !== undefined && Boolean(picked.email || picked.phone)
}
