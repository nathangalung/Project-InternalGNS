import type { ClientCard } from "@/features/quotations/types"
import { formatPhone } from "@/lib/format"
import type { InvoiceDetail, UpdateInvoiceRecipientInput } from "@/types/api"

// Label for a company recipient.
export const COMPANY_RECIPIENT = "Email Perusahaan"

// Client card, contact is the stored recipient.
export function clientCardOf(inv: InvoiceDetail): ClientCard {
  return {
    contactName: inv.billToCompany ? COMPANY_RECIPIENT : inv.contactName,
    phone: formatPhone(inv.contactDialCode, inv.contactPhone),
    email: inv.contactEmail,
    tkuId: inv.companyTkuId,
    npwp: inv.companyNpwp,
    address: inv.companyAddress,
    country: inv.companyCountryCode,
    referenceNumber: inv.clientRefNo,
  }
}

// A contact id, or the company.
export type RecipientChoice = number | "company"

// The stored recipient as a choice.
export function recipientChoice(
  inv: Pick<InvoiceDetail, "billToCompany" | "contactId">,
): RecipientChoice | undefined {
  return inv.billToCompany ? "company" : inv.contactId
}

// A choice as the request body.
export function recipientInput(choice: RecipientChoice): UpdateInvoiceRecipientInput {
  return choice === "company"
    ? { billToCompany: true }
    : { contactId: choice, billToCompany: false }
}
