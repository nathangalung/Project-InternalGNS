import { createFileRoute } from "@tanstack/react-router"
import { Receivables } from "@/features/ledger/BillList"
import { validateBillSearch } from "@/features/ledger/list-search"

export const Route = createFileRoute("/_authed/receivables/")({
  validateSearch: validateBillSearch,
  component: Receivables,
})
