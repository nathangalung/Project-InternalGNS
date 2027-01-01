import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useMemo } from "react"
import LoadingState from "@/components/shared/LoadingState"
import NotFoundState from "@/components/shared/NotFoundState"
import RouteErrorFallback from "@/components/shared/RouteErrorFallback"
import { clientCardFields, documentContact } from "@/features/clients/clientCard"
import { useClient } from "@/features/clients/hooks"
import { usePurchaseOrderByQuotation } from "@/features/purchaseOrders/hooks"
import PurchaseOrderDetail from "@/features/purchaseOrders/PurchaseOrderDetail"
import { useTrailState } from "@/hooks/useNavTrail"
import { isMissing } from "@/lib/errors"

export const Route = createFileRoute("/_authed/purchase-orders/$id/")({
  component: PurchaseOrderDetailRoute,
})

// $id is the quotation id.
function PurchaseOrderDetailRoute() {
  const { id } = Route.useParams()
  const navigate = useNavigate()
  const state = useTrailState()

  const numericId = Number(id)
  const quotationId = Number.isInteger(numericId) && numericId > 0 ? numericId : undefined
  const { data: po, isLoading, error, refetch } = usePurchaseOrderByQuotation(quotationId)
  const { data: client } = useClient(po?.companyClientId)

  const clientCard = useMemo(
    () =>
      po
        ? clientCardFields(
            { contactName: po.contactName, referenceNumber: po.clientRefNo },
            client,
            documentContact(po),
          )
        : undefined,
    [po, client],
  )

  if (!po) {
    if (isLoading) return <LoadingState label="Memuat data Purchase Order..." />
    // A bad id is missing, rest retries.
    if (error && !isMissing(error)) {
      return <RouteErrorFallback error={error} reset={() => void refetch()} />
    }
    return (
      <NotFoundState
        title="Purchase Order Tidak Ditemukan"
        size="page"
        backTo={{ to: "/purchase-orders", label: "Kembali ke Daftar Purchase Order" }}
      />
    )
  }

  return (
    <PurchaseOrderDetail
      po={po}
      clientCard={clientCard}
      onEdit={() => void navigate({ to: "/purchase-orders/$id/edit", params: { id }, state })}
    />
  )
}
