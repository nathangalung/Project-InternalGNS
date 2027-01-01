import type { ShippingRow } from "@/features/quotations/types"
import { formatAddress, formatRupiah } from "@/lib/format"
import { ui } from "@/lib/ui"
import Fact, { Unset } from "../Fact"

type ShippingSummaryProps = {
  shipping: Pick<ShippingRow, "name" | "address" | "days" | "unitPrice">
  // Hidden for roles seeing no harga jual.
  showPrice?: boolean
  // Invoices store no shipping days.
  showDays?: boolean
}

// Where, when and how much.
export default function ShippingSummary({
  shipping,
  showPrice = true,
  showDays = true,
}: ShippingSummaryProps) {
  // Older lines carry only a name.
  const address = formatAddress(shipping.address) || shipping.name.replace(/^SHIPPING( - )?/, "")
  return (
    <section>
      <h2 className={`${ui.sectionTitle} mb-3`}>Detail Pengiriman</h2>
      <dl
        className={`${ui.panel} grid grid-cols-[repeat(auto-fit,minmax(min(100%,13.5rem),1fr))] gap-x-6 gap-y-4`}
      >
        <Fact label="Alamat Pengiriman Barang">{address || <Unset />}</Fact>
        {showDays && (
          <Fact label="Waktu Pengiriman">
            {shipping.days ? `${shipping.days} hari` : <Unset />}
          </Fact>
        )}
        {showPrice && <Fact label="Biaya Pengiriman">{formatRupiah(shipping.unitPrice)}</Fact>}
      </dl>
    </section>
  )
}
