import { createFileRoute } from "@tanstack/react-router"
import NotFoundState from "@/components/shared/NotFoundState"
import PurchaseDetail from "@/features/purchases/PurchaseDetail"
import { positiveInt } from "@/lib/list-search"

export const Route = createFileRoute("/_authed/purchases/$id/")({
  component: PurchaseDetailRoute,
})

function PurchaseDetailRoute() {
  const id = positiveInt(Route.useParams().id, Number.MAX_SAFE_INTEGER)
  if (!id) return <NotFoundState title="Pembelian Tidak Ditemukan" size="page" />
  return <PurchaseDetail key={id} purchaseId={id} />
}
