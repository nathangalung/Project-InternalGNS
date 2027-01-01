import type * as clientsApi from "@/features/clients/api"
import { ui } from "@/lib/ui"
import type { ClientRow } from "@/types/api"

// Field class strings.
export const optionalCls = "text-[13px] font-normal text-dark-600"

export const fieldErrorCls = "mt-1 block text-[13px] text-error"

export const fieldHintCls = "mt-1 block text-[13px] text-dark-600"

export const inputCls = `${ui.fieldInput} font-sans ${ui.disabledField}`

export type ClientAddForm = {
  companyName: string
  countryCode: string
  address: string
  // Preview only, uploads after save.
  logo: string
  contactName: string
  phone: string
  email: string
  npwp: string
  tku: string
}

export const INITIAL_FORM: ClientAddForm = {
  companyName: "",
  countryCode: "IDN",
  address: "",
  logo: "",
  contactName: "",
  phone: "",
  email: "",
  npwp: "",
  tku: "",
}

type SaveClientDeps = {
  createClient: (input: Parameters<typeof clientsApi.create>[0]) => Promise<ClientRow>
  createContact: (
    companyId: number,
    input: Parameters<typeof clientsApi.createContact>[1],
  ) => Promise<unknown>
  onCreated: (created: ClientRow) => void
}

// onCreated first, so retries skip the client.
export async function saveClientWithContact(
  form: ClientAddForm,
  existing: ClientRow | null,
  deps: SaveClientDeps,
): Promise<ClientRow> {
  const countryCode = form.countryCode || "IDN"
  let client = existing
  if (!client) {
    client = await deps.createClient({
      name: form.companyName.trim(),
      countryCode,
      address: form.address.trim() || undefined,
      email: form.email.trim() || undefined,
      npwp: form.npwp.trim() || undefined,
      tkuId: form.tku.trim() || undefined,
    })
    deps.onCreated(client)
  }
  await deps.createContact(client.id, {
    name: form.contactName.trim(),
    phone: form.phone.trim() || undefined,
    email: form.email.trim() || undefined,
    countryCode,
  })
  return client
}
