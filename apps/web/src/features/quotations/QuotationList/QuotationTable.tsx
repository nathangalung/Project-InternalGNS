import EntityLink from "@/components/shared/EntityLink"
import EyeIcon from "@/components/shared/EyeIcon"
import SortHeader from "@/components/shared/SortHeader"
import StatusBadge from "@/components/shared/StatusBadge"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import type { ListSort } from "@/lib/list-search"
import { ui } from "@/lib/ui"
import { type QuotationRow, quotationStatusBadge, type SortableRowKey } from "./quotationRow"

type QuotationTableProps = {
  rows: QuotationRow[]
  isLoading: boolean
  sort: ListSort<SortableRowKey> | null
  onSort: (next: ListSort<SortableRowKey>) => void
  onViewDetail?: (id: string) => void
  onDownload?: (row: QuotationRow) => void
  // Empty-state text, aware of search and filters
  emptyText: string
  // Columns a role may see
  showCost?: boolean
  showTotal?: boolean
}

// Sortable rows with action buttons.
export default function QuotationTable({
  rows,
  isLoading,
  sort,
  onSort,
  onViewDetail,
  onDownload,
  emptyText,
  showCost = true,
  showTotal = true,
}: QuotationTableProps) {
  const cols = 5 + Number(showCost) + Number(showTotal)
  const sorting = { sort, onSort }
  return (
    <table className="w-full min-w-full border-collapse">
      <thead>
        <tr className={ui.theadRow}>
          <SortHeader label="Nomor Quotation" sortKey="displayNo" {...sorting} />
          <SortHeader
            label="Nama Klien"
            sortKey="client"
            className="w-full min-w-[9rem]"
            {...sorting}
          />
          <SortHeader label="Tanggal" sortKey="date" first="desc" {...sorting} />
          {showCost && (
            <SortHeader label="Total Harga Beli" sortKey="totalCost" first="desc" {...sorting} />
          )}
          {showTotal && (
            <SortHeader label="Total Quotation" sortKey="total" first="desc" {...sorting} />
          )}
          <SortHeader label="Status" sortKey="status" {...sorting} />
          <th className={ui.th}>{onDownload ? "Aksi" : "Detail"}</th>
        </tr>
      </thead>
      <tbody>
        {isLoading && <TableLoadingRow colSpan={cols} />}
        {!isLoading && rows.length === 0 && (
          <TableEmptyRow colSpan={cols}>{emptyText}</TableEmptyRow>
        )}
        {!isLoading &&
          rows.map((row) => {
            const badge = quotationStatusBadge[row.status]
            return (
              <tr key={row.id} className={ui.tr}>
                <td className={`${ui.td} whitespace-nowrap font-semibold`}>
                  <EntityLink kind="quotation" id={Number(row.id)}>
                    {row.displayNo}
                  </EntityLink>
                </td>
                <td className={`${ui.td} font-medium text-dark-900`}>
                  <EntityLink kind="client" id={row.clientId} tone="name">
                    {row.client}
                  </EntityLink>
                </td>
                <td className={`${ui.tdCenter} whitespace-nowrap`}>{row.date}</td>
                {showCost && (
                  <td className={`${ui.tdMoney} whitespace-nowrap`}>{row.totalCost ?? "-"}</td>
                )}
                {showTotal && (
                  <td className={`${ui.tdMoney} whitespace-nowrap font-semibold text-dark-900`}>
                    {row.total ?? "-"}
                  </td>
                )}
                <td className={ui.tdCenter}>
                  <StatusBadge bg={badge.bg} color={badge.color}>
                    {row.status}
                  </StatusBadge>
                </td>
                <td className={ui.tdCenter}>
                  <div className="flex items-center justify-center gap-3">
                    <button
                      type="button"
                      className={ui.iconAction}
                      title="Lihat"
                      aria-label={`Lihat ${row.displayNo}`}
                      onClick={() => onViewDetail?.(row.id)}
                    >
                      <EyeIcon size={18} />
                    </button>
                    {onDownload && (
                      <button
                        type="button"
                        className={ui.iconAction}
                        title="Unduh PDF"
                        aria-label={`Unduh PDF ${row.displayNo}`}
                        onClick={() => onDownload?.(row)}
                      >
                        <svg
                          aria-hidden="true"
                          width="18"
                          height="18"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="7 10 12 15 17 10" />
                          <line x1="12" y1="15" x2="12" y2="3" />
                        </svg>
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            )
          })}
      </tbody>
    </table>
  )
}
