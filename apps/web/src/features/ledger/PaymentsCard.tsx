import { useState } from "react"
import LoadError from "@/components/shared/LoadError"
import { useMe } from "@/features/auth/hooks"
import { errorMessage } from "@/lib/errors"
import { formatDate, formatRupiah, toNum } from "@/lib/format"
import { managesInvoices } from "@/lib/rbac"
import { toast } from "@/lib/toast"
import { linkAction, ui } from "@/lib/ui"
import type { PaymentRow } from "@/types/api"
import type { BillSide } from "./api"
import * as ledgerApi from "./api"
import { type Bill, remaining } from "./helpers"
import { usePayments } from "./hooks"
import PaymentModal from "./PaymentModal"
import SlipModal from "./SlipModal"

export function ProofLink({ entryId }: { entryId: number }) {
  return (
    <button
      type="button"
      className={linkAction}
      onClick={() =>
        void ledgerApi
          .openProof(entryId)
          .catch((err) => toast.error(errorMessage(err, "Gagal membuka bukti pembayaran.")))
      }
    >
      Lihat Bukti
    </button>
  )
}

// A document's payments and what is left.
export default function PaymentsCard({
  side,
  doc,
  payable,
  cancelled = false,
}: {
  side: BillSide
  doc: Omit<Bill, "side" | "due"> & { total: string }
  // False once settled
  payable: boolean
  // Owes nothing, may get money back
  cancelled?: boolean
}) {
  const { data, isPending, isError, isFetching, refetch } = usePayments(side, doc.id)
  const [paying, setPaying] = useState(false)
  const [slip, setSlip] = useState<PaymentRow | null>(null)
  const due = remaining(side, cancelled ? null : doc.total, data ?? [])
  // Older paid invoices have no rows.
  const left = payable ? toNum(due) : 0
  // Finance input takes no money back out.
  const refunds = managesInvoices(useMe().data?.role)
  const open = data !== undefined && (left > 0 || (left < 0 && refunds))
  const inward = side === "receivables"

  // A cancelled invoice nobody paid.
  if (cancelled && inward && !isError && !data?.length) return null

  return (
    <section className={`${ui.panel} flex flex-col gap-4`} aria-label="Pembayaran">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={ui.sectionTitle}>Pembayaran</h2>
          {data && (
            <p className="m-0 mt-1 text-sm text-dark-500">
              {left === 0
                ? cancelled
                  ? `${inward ? "Invoice" : "Pembelian"} dibatalkan, tidak ada yang perlu dibayar${inward ? " klien" : ""}.`
                  : "Sudah lunas."
                : left > 0
                  ? `Sisa ${formatRupiah(left)} dari ${formatRupiah(doc.total)}.`
                  : `Lebih bayar ${formatRupiah(-left)}, harus dikembalikan ${inward ? "ke klien" : "vendor"}.`}
            </p>
          )}
        </div>
        {open && (
          <button type="button" className={ui.btnPrimary} onClick={() => setPaying(true)}>
            {left < 0 ? "Catat Uang Kembali" : "Catat Pembayaran"}
          </button>
        )}
      </div>
      {isError && (
        <LoadError
          message="Gagal memuat pembayaran."
          onRetry={() => void refetch()}
          retrying={isFetching}
        />
      )}
      {isPending && <p className="m-0 text-sm text-dark-500">Memuat pembayaran…</p>}
      {data?.length === 0 && (
        <p className="m-0 text-sm text-dark-500">Belum ada pembayaran yang dicatat.</p>
      )}
      {data && data.length > 0 && (
        <div className={ui.tableWrap}>
          <table className="w-full min-w-[760px] border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <th className={ui.thTight}>Tanggal</th>
                <th className={ui.thTight}>Rekening</th>
                <th className={ui.thTight}>Jumlah</th>
                {side === "receivables" && <th className={ui.thTight}>PPh Dipotong</th>}
                <th className={ui.thTight}>Keterangan</th>
                <th className={ui.thTight}>Dicatat Oleh</th>
              </tr>
            </thead>
            <tbody>
              {data.map((p) => (
                <tr key={p.id} className={ui.tr}>
                  <td className={ui.tdTightCenter}>{formatDate(p.entryDate)}</td>
                  <td className={ui.tdTightCenter}>{p.accountName}</td>
                  <td className={`${ui.tdTightCenter} font-semibold`}>
                    {formatRupiah(p.amount)}
                    {(p.direction === "in") !== inward && (
                      <span className="block text-[12px] font-normal text-dark-500">
                        Uang kembali
                      </span>
                    )}
                  </td>
                  {side === "receivables" && (
                    <td className={ui.tdTightCenter}>
                      {formatRupiah(p.pphAmount)}
                      {toNum(p.pphAmount) > 0 && (
                        <span className="block text-[12px] text-dark-500">
                          {p.pphDocNo ?? "Belum ada bukti potong"}{" "}
                          <button
                            type="button"
                            className={linkAction}
                            aria-label={`${p.pphDocNo ? "Ubah" : "Isi"} bukti potong ${formatDate(p.entryDate)}`}
                            onClick={() => setSlip(p)}
                          >
                            {p.pphDocNo ? "Ubah" : "Isi"}
                          </button>
                        </span>
                      )}
                    </td>
                  )}
                  <td className={`${ui.tdTight} break-words`}>
                    {p.description} {p.hasProof && <ProofLink entryId={p.id} />}
                  </td>
                  <td className={ui.tdTightCenter}>{p.createdByName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {slip && <SlipModal invoiceId={doc.id} payment={slip} onClose={() => setSlip(null)} />}
      {paying && open && (
        <PaymentModal bill={{ ...doc, side, due }} onClose={() => setPaying(false)} />
      )}
    </section>
  )
}
