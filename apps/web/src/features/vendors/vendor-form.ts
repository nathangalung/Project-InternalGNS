import { type FormErrors, formErrors } from "@/lib/form-errors"
import { VENDOR_REACH_ERROR } from "@/lib/store-link"

const VENDOR_FORM_FIELDS = [
  "name",
  "contactName",
  "phone",
  "email",
  "storeUrl",
  "location",
] as const

// Reach shows once, not four times.
export type VendorFormField = (typeof VENDOR_FORM_FIELDS)[number] | "reach"

const REACH_KEYS = ["phone", "email", "storeUrl", "location"] as const

// Route save errors to their inputs.
export function vendorFormErrors(err: unknown, fallback: string): FormErrors<VendorFormField> {
  const split = formErrors(err, VENDOR_FORM_FIELDS, fallback)
  const fields: Partial<Record<VendorFormField, string>> = { ...split.fields }
  for (const key of REACH_KEYS) {
    if (fields[key] !== VENDOR_REACH_ERROR) continue
    delete fields[key]
    fields.reach = VENDOR_REACH_ERROR
  }
  return { fields, banner: split.banner }
}
