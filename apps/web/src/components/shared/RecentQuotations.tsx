import type { ReactNode } from "react"
import StatusBadge from "@/components/shared/StatusBadge"
import { TableEmptyRow, TableLoadingRow } from "@/components/shared/TableStates"
import { quotationBadge, quotationStatusLabel } from "@/lib/status"
import { ui } from "@/lib/ui"
import type { QuotationStatus } from "@/types/api"

// What the 5 rows are.
const INTRO = {
  klien: "Daftar 5 quotation terbaru yang sudah dikirim ke klien.",
  vendor: "Daftar 5 produk terbaru dari vendor ini di quotation yang sudah dikirim ke klien.",
  produk: "Daftar 5 penawaran terbaru produk ini di quotation yang sudah dikirim ke klien.",
}

type RecentQuotationsProps<T> = {
  // Record noun for the texts
  subject: keyof typeof INTRO
  rows: T[] | undefined
  isPending: boolean
  isError: boolean
  columns: { label: string }[]
  rowKey: (row: T) => string
  renderRow: (row: T) => ReactNode
}

// Newest 5 quotations that reached client.
export default function RecentQuotations<T>({
  subject,
  rows,
  isPending,
  isError,
  columns,
  rowKey,
  renderRow,
}: RecentQuotationsProps<T>) {
  const span = columns.length
  return (
    <section aria-labelledby="recent-quotations" className="flex flex-col gap-3">
      <div>
        <h2 id="recent-quotations" className={ui.sectionTitle}>
          Quotation Terakhir
        </h2>
        <p className="mt-1 text-sm text-dark-600">{INTRO[subject]}</p>
      </div>
      <div className={ui.tableWrap}>
        <table className="w-full min-w-[720px] border-collapse">
          <thead>
            <tr className={ui.theadRow}>
              {columns.map((c) => (
                <th key={c.label} className={ui.th}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {isPending && <TableLoadingRow colSpan={span} />}
            {isError && <TableEmptyRow colSpan={span}>Gagal memuat quotation.</TableEmptyRow>}
            {!isPending && !isError && (rows ?? []).length === 0 && (
              <TableEmptyRow colSpan={span}>Belum ada quotation untuk {subject} ini.</TableEmptyRow>
            )}
            {!isPending &&
              !isError &&
              (rows ?? []).map((row) => (
                <tr key={rowKey(row)} className={ui.tr}>
                  {renderRow(row)}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

// Quotation status badge.
export function QuotationStatusBadge({ status }: { status: QuotationStatus }) {
  const label = quotationStatusLabel(status)
  const badge = quotationBadge[label]
  return (
    <StatusBadge bg={badge.bg} color={badge.color}>
      {label}
    </StatusBadge>
  )
}
