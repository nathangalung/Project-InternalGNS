import EntityLink from "@/components/shared/EntityLink"
import Modal from "@/components/shared/Modal"
import { ui } from "@/lib/ui"
import type { CoretaxRefusal, CoretaxRefusalReason } from "@/types/api"

type CoretaxRefusalModalProps = {
  refused: CoretaxRefusal[]
  onClose: () => void
}

// Reason heading and fix
const REASONS: { reason: CoretaxRefusalReason; title: string; fix: string }[] = [
  {
    reason: "npwp_missing",
    title: "NPWP Pembeli Belum Ada",
    fix: "Lengkapi NPWP di data klien, lalu batalkan invoice dan terbitkan Pengganti.",
  },
  {
    reason: "tku_invalid",
    title: "Nomor TKU Klien Belum Benar",
    fix: "Perbaiki Nomor TKU di data klien, lalu ekspor lagi.",
  },
  {
    reason: "tku_mismatch",
    title: "NPWP Klien Berubah",
    fix: "Nomor TKU klien tidak cocok dengan NPWP di invoice. Batalkan invoice, lalu terbitkan Pengganti.",
  },
  {
    reason: "paid",
    title: "Invoice Sudah Lunas",
    fix: "Invoice lunas tidak bisa diubah lagi. Pilih periode ekspor yang tidak memuatnya.",
  },
]

// Refused invoices by reason
export default function CoretaxRefusalModal({ refused, onClose }: CoretaxRefusalModalProps) {
  return (
    <Modal
      title="Ekspor Coretax Ditolak"
      onClose={onClose}
      footer={
        <button type="button" className={ui.modalSubmit} onClick={onClose}>
          Mengerti
        </button>
      }
    >
      <p className="m-0 text-sm text-dark-600">
        Ada {refused.length} invoice yang belum bisa diekspor ke Coretax.
      </p>
      {REASONS.map(({ reason, title, fix }) => {
        const rows = refused.filter((r) => r.reason === reason)
        if (rows.length === 0) return null
        return (
          <section key={reason} className="border-t border-dark-200 pt-4 text-sm text-dark-900">
            <h3 className="m-0 text-sm font-semibold">{title}</h3>
            <p className="m-0 mt-1 text-dark-600">{fix}</p>
            <ul className="m-0 mt-2 list-disc pl-5 leading-6">
              {rows.map((r) => (
                <li key={r.invoiceId}>
                  <EntityLink kind="invoice" quotationId={r.quotationId}>
                    {r.invoiceNo}
                  </EntityLink>
                  {", "}
                  {reason === "npwp_missing" || reason === "tku_invalid" ? (
                    <EntityLink kind="client" id={r.clientId}>
                      {r.clientName}
                    </EntityLink>
                  ) : (
                    r.clientName
                  )}
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </Modal>
  )
}
