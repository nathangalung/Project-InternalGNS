import EntityLink from "@/components/shared/EntityLink"
import RecentQuotations, { QuotationStatusBadge } from "@/components/shared/RecentQuotations"
import { useMe } from "@/features/auth/hooks"
import { useClientRecentQuotations } from "@/features/clients/hooks"
import { formatDate, formatRupiah } from "@/lib/format"
import { seesSelling } from "@/lib/rbac"
import { ui } from "@/lib/ui"

const columns = [
  { label: "Tanggal" },
  { label: "No. Quotation" },
  { label: "Narahubung" },
  { label: "Jumlah Produk" },
  { label: "Total Quotation" },
  { label: "Status" },
]

// Total hidden from roles without selling.
export default function ClientQuotations({ clientId }: { clientId: number }) {
  const { data, isPending, isError } = useClientRecentQuotations(clientId)
  const showTotal = seesSelling(useMe().data?.role)
  return (
    <RecentQuotations
      subject="klien"
      rows={data}
      isPending={isPending}
      isError={isError}
      columns={showTotal ? columns : columns.filter((c) => c.label !== "Total Quotation")}
      rowKey={(r) => String(r.id)}
      renderRow={(r) => (
        <>
          <td className={`${ui.tdCenter} whitespace-nowrap`}>{formatDate(r.createdAt)}</td>
          <td className={`${ui.td} whitespace-nowrap`}>
            <EntityLink kind="quotation" id={r.id}>
              {r.quotationNo}
            </EntityLink>
          </td>
          <td className={ui.td}>{r.contactName ?? "-"}</td>
          <td className={ui.tdCenter}>{r.productCount}</td>
          {showTotal && (
            <td className={`${ui.tdMoney} text-dark-900`}>{formatRupiah(r.grandTotal)}</td>
          )}
          <td className={ui.tdCenter}>
            <QuotationStatusBadge status={r.status} />
          </td>
        </>
      )}
    />
  )
}
