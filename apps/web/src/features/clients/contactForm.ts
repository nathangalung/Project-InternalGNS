import type { UpdateContactInput } from "@/features/clients/api"
import { ApiError } from "@/lib/api-client"

export type ContactFormValues = {
  name: string
  phone: string
  email: string
  title: string
}

// Blank email or title sends "" to clear.
export function contactUpdateBody(f: ContactFormValues, countryCode: string): UpdateContactInput {
  return {
    name: f.name.trim(),
    phone: f.phone.trim() || undefined,
    email: f.email.trim(),
    title: f.title.trim(),
    countryCode,
  }
}

// Taken contact email, shown on its input.
export function contactEmailError(err: unknown): string | undefined {
  if (!(err instanceof ApiError) || err.status !== 422) return undefined
  const msg = err.body?.fields?.email?.trim()
  return msg ? msg : undefined
}
