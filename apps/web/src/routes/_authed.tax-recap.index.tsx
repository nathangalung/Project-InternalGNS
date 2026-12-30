import { createFileRoute } from "@tanstack/react-router"
import { validateTaxSearch } from "@/features/ledger/list-search"
import TaxRecap from "@/features/ledger/TaxRecap"

export const Route = createFileRoute("/_authed/tax-recap/")({
  validateSearch: validateTaxSearch,
  component: TaxRecap,
})
