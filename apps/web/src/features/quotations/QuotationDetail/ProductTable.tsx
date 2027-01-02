import { useState } from "react"
import EntityLink from "@/components/shared/EntityLink"
import PageButtons from "@/components/shared/PageButtons"
import Pagination from "@/components/shared/Pagination"
import StatusBadge from "@/components/shared/StatusBadge"
import StoreLink from "@/components/shared/StoreLink"
import type { ProductRow } from "@/features/quotations/types"
import { TONE } from "@/lib/badge-tone"
import { formatNumber, formatRupiah as formatRp } from "@/lib/format"
import { clampPage, PAGE_SIZE_OPTIONS, pageCount } from "@/lib/pagination"
import { linkAction, ui } from "@/lib/ui"
import AuthorMarks from "../AuthorMarks"
import InternalNote from "../InternalNote"
import { offerDiffers } from "../lines"
import RequestOffer from "../RequestOffer"

type ProductTableProps = {
  // Harga beli, shown before saving
  showCost?: boolean
  showProfit?: boolean
  // PO and invoice bill the offer only.
  showRequest?: boolean
  // Vendor and links under the offer.
  showVendor?: boolean
  // Absent for roles seeing no prices.
  showPrices?: boolean
  // Page buttons above the table too.
  topPager?: boolean
  // Absent for read-only roles.
  onEditStoreLink?: (row: ProductRow) => void
  products: ProductRow[]
}

// Vendor, its links, who wrote it.
function LineMeta({
  row,
  showVendor,
  onEditStoreLink,
}: {
  row: ProductRow
  showVendor: boolean
  onEditStoreLink?: (row: ProductRow) => void
}) {
  const vendor = showVendor && Boolean(row.vendor || row.productUrl)
  if (!vendor && !row.createdBy) return null
  // Link belongs to product and vendor.
  const editable = onEditStoreLink && row.itemId !== undefined && row.vendorId !== undefined
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-dark-600">
      {vendor && (
        <>
          {row.vendor && (
            <EntityLink kind="vendor" id={row.vendorId} tone="name">
              {row.vendor}
            </EntityLink>
          )}
          <StoreLink kind="store" labeled url={row.vendorStoreUrl} />
          <StoreLink labeled url={row.productUrl} />
          {editable && (
            <button
              type="button"
              className={`${linkAction} whitespace-nowrap text-left`}
              onClick={() => onEditStoreLink(row)}
            >
              {row.productUrl ? "Ubah Link Produk" : "Tambah Link Produk"}
            </button>
          )}
        </>
      )}
      <AuthorMarks createdBy={row.createdBy} editedBy={row.editedBy} compact />
    </div>
  )
}

// Product lines, paged past 5.
export default function ProductTable({
  products,
  showCost = false,
  showProfit = true,
  showRequest = true,
  showVendor = false,
  showPrices = true,
  topPager = false,
  onEditStoreLink,
}: ProductTableProps) {
  const [rawPage, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE_OPTIONS[0])

  if (products.length === 0) return null

  const total = products.length
  const totalPages = pageCount(total, pageSize)
  const page = clampPage(rawPage, totalPages)
  const start = (page - 1) * pageSize
  const slice = products.slice(start, start + pageSize)
  const paged = total > PAGE_SIZE_OPTIONS[0]

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className={ui.sectionTitle}>Detail Produk</h2>
        {topPager && paged && (
          <nav aria-label="Halaman produk di atas tabel">
            <PageButtons currentPage={page} totalPages={totalPages} onPage={setPage} />
          </nav>
        )}
      </div>
      <div className="overflow-hidden rounded-lg border border-dark-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-full table-auto border-collapse max-lg:min-w-[760px]">
            <thead>
              <tr className={ui.theadRow}>
                {showRequest ? (
                  <>
                    <th className={ui.th}>Permintaan Klien</th>
                    <th className={ui.th}>Penawaran</th>
                  </>
                ) : (
                  <th className={ui.th}>Produk</th>
                )}
                <th className={ui.th}>Jumlah</th>
                <th className={ui.th}>Satuan</th>
                {showCost && <th className={ui.th}>Harga Beli Satuan</th>}
                {showPrices && <th className={ui.th}>Harga Jual Satuan</th>}
                {showPrices && showProfit && <th className={ui.th}>Profit</th>}
                {showPrices && <th className={ui.th}>Total</th>}
              </tr>
            </thead>
            <tbody>
              {slice.map((p, i) => {
                // No own request shows the offer.
                const own = Boolean(p.requestedName)
                const requestImpa = own ? (p.requestedImpa ?? "") : p.impaCode
                const requestName = own ? p.requestedName : p.name
                return (
                  <tr key={p.lineId ?? start + i} className={ui.tr}>
                    <RequestOffer
                      asCells
                      hideRequest={!showRequest}
                      request={{ impaCode: requestImpa, name: requestName }}
                      offer={{
                        impaCode: p.impaCode,
                        name: (
                          <EntityLink kind="product" id={p.itemId} tone="name">
                            {p.name}
                          </EntityLink>
                        ),
                      }}
                      differs={showRequest && offerDiffers(p)}
                      noOffer={p.noOffer}
                      offerNote={
                        <>
                          {p.unchecked && (
                            <div className="mt-1">
                              <StatusBadge {...TONE.amber}>Belum dicek</StatusBadge>
                            </div>
                          )}
                          <LineMeta
                            row={p}
                            showVendor={showVendor && !p.noOffer}
                            onEditStoreLink={onEditStoreLink}
                          />
                          <InternalNote note={p.internalNote} />
                        </>
                      }
                    />
                    <td className={ui.tdCenter}>{formatNumber(p.qty)}</td>
                    <td className={ui.tdCenter}>{p.unit}</td>
                    {showCost && (
                      <td className={ui.tdMoney}>
                        {p.costPrice === undefined ? "-" : formatRp(p.costPrice)}
                      </td>
                    )}
                    {showPrices && <td className={ui.tdMoney}>{formatRp(p.unitPrice)}</td>}
                    {showPrices && showProfit && (
                      <td className={ui.tdMoney}>{formatRp(p.qty * p.unitProfit)}</td>
                    )}
                    {showPrices && (
                      <td className={`${ui.tdMoney} font-semibold text-dark-900`}>
                        {formatRp(p.qty * p.unitPrice)}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {paged && (
          <Pagination
            totalItems={total}
            startIndex={start}
            itemsPerPage={pageSize}
            currentPage={page}
            totalPages={totalPages}
            resourceLabel="Produk"
            rowsPerPageOptions={PAGE_SIZE_OPTIONS}
            onItemsPerPage={(n) => {
              setPageSize(n)
              setPage(1)
            }}
            onPage={setPage}
          />
        )}
      </div>
    </section>
  )
}
