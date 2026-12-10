import type { ShippingRow } from "@/features/quotations/types"
import { formatRupiah as formatRp } from "@/lib/format"
import { ui } from "@/lib/ui"
import { qe } from "../wizard-styles"

interface ShippingTableProps {
  shipping: ShippingRow
  // Hidden for roles seeing no harga jual.
  showPrice?: boolean
  // Invoices store no shipping days.
  showDays?: boolean
}

// Single shipping row with formatting.
export default function ShippingTable({
  shipping,
  showPrice = true,
  showDays = true,
}: ShippingTableProps) {
  return (
    <div>
      <h2 className={`${qe.sectionTitle} mb-3`}>Detail Pengiriman</h2>
      <div className={ui.tableWrap}>
        <table className="w-full min-w-full table-auto border-collapse lg:table-fixed">
          <thead>
            <tr className={ui.theadRow}>
              <th className={ui.thCenter}>Nama</th>
              {showDays && <th className={`${ui.thCenter} w-[200px]`}>Waktu Pengiriman (Hari)</th>}
              {showPrice && (
                <>
                  <th className={`${ui.thCenter} w-[160px]`}>Harga Jual Satuan</th>
                  <th className={`${ui.thCenter} w-[160px]`}>Total</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            <tr className={ui.tr}>
              <td className={`${ui.tdCenter} min-w-[200px] break-words font-medium text-dark-900`}>
                {shipping.nama}
              </td>
              {showDays && <td className={`${ui.tdCenter} truncate`}>{shipping.hari ?? "-"}</td>}
              {showPrice && (
                <>
                  <td className={`${ui.tdCenter} truncate`}>{formatRp(shipping.hargaSatuan)}</td>
                  <td className={`${ui.tdCenter} truncate font-bold text-dark-900`}>
                    {formatRp(shipping.hargaSatuan)}
                  </td>
                </>
              )}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}
