import { createFileRoute } from "@tanstack/react-router"
import { Payables } from "@/features/ledger/BillList"
import { validateBillSearch } from "@/features/ledger/list-search"

export const Route = createFileRoute("/_authed/payables/")({
  validateSearch: validateBillSearch,
  component: Payables,
})
