import { createFileRoute } from "@tanstack/react-router"
import NotFoundState from "@/components/shared/NotFoundState"
import PurchaseForm from "@/features/purchases/PurchaseForm"
import { positiveInt } from "@/lib/list-search"

export const Route = createFileRoute("/_authed/purchases/$id/edit")({
  component: PurchaseEditRoute,
})

function PurchaseEditRoute() {
  const id = positiveInt(Route.useParams().id, Number.MAX_SAFE_INTEGER)
  if (!id) return <NotFoundState title="Pembelian Tidak Ditemukan" size="page" />
  return <PurchaseForm key={id} purchaseId={id} />
}
