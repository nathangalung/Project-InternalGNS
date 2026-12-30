import EmailText from "@/components/shared/EmailText"
import EntityLink from "@/components/shared/EntityLink"
import CountryName from "@/features/countries/CountryName"
import type { ClientInfo } from "@/features/quotations/types"
import { formatAddress } from "@/lib/format"
import { ui } from "@/lib/ui"
import { qe } from "../wizard-styles"

type ClientSummaryCardProps = {
  clientName: string
  // Links the name when set
  clientId?: number
  clientInitials: string
  clientInfo?: ClientInfo
  shippingAlamat?: string
  // Opens the contact re-pick
  onChangeContact?: () => void
  // Invoice says Penerima
  contactLabel?: string
  // Opens Ganti Klien
  onChangeClient?: () => void
  // Why the client stays, or changes.
  clientNote?: string
  // Shown when given, null unset.
  paymentTerms?: string | null
}

const fieldLabel = "mb-1 text-[11px] font-semibold uppercase text-[#6B7280]"
const fieldValue = "text-sm font-medium text-[#111827] [overflow-wrap:break-word]"
const fieldValueSemibold = "text-sm font-semibold text-[#111827] [overflow-wrap:break-word]"
const emptyValue = "text-sm font-medium italic text-dark-500"

// Client header card.
export default function ClientSummaryCard({
  clientName,
  clientId,
  clientInitials,
  clientInfo,
  shippingAlamat,
  onChangeContact,
  contactLabel = "Narahubung",
  onChangeClient,
  clientNote,
  paymentTerms,
}: ClientSummaryCardProps) {
  const ci = clientInfo
  return (
    <div>
      <h2 className={`${qe.sectionTitle} mb-3`}>Ringkasan Klien</h2>
      <div className="overflow-hidden rounded-lg border border-[rgba(204,195,216,0.2)] bg-white">
        <div className="flex flex-wrap items-center gap-4 border-b border-[rgba(204,195,216,0.15)] bg-[linear-gradient(135deg,rgba(99,14,212,0.04)_0%,rgba(99,14,212,0.01)_100%)] px-6 py-5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[rgba(99,14,212,0.12)]">
            <span className="text-base font-extrabold tracking-[-0.5px] text-primary-700">
              {clientInitials}
            </span>
          </div>
          <div className="min-w-0 flex-1 basis-48">
            <div className="mb-1 text-base font-bold text-[#111827]">
              <EntityLink kind="client" id={clientId} tone="name">
                {clientName}
              </EntityLink>
            </div>
            <span className="text-xs font-medium text-[#6B7280]">
              <CountryName code={ci?.country} />
            </span>
            {clientNote && <p className="m-0 mt-1 text-xs text-[#6B7280]">{clientNote}</p>}
          </div>
          {onChangeClient && (
            <button type="button" onClick={onChangeClient} className={`${ui.btnOutline} px-4`}>
              Ganti Klien
            </button>
          )}
        </div>

        <div className="border-b border-[rgba(204,195,216,0.15)] px-6 py-5">
          <div className="mb-4 text-[10px] font-bold uppercase tracking-[1px] text-dark-500">
            Kontak &amp; Legalitas
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-x-6 gap-y-5 *:min-w-0">
            <div>
              <div className={fieldLabel}>{contactLabel}</div>
              <div className={fieldValueSemibold}>{ci?.narahubung || "-"}</div>
              {onChangeContact && (
                <button
                  type="button"
                  onClick={onChangeContact}
                  className={`mt-1 p-0 text-xs font-semibold ${ui.entityLink}`}
                >
                  Ganti {contactLabel}
                </button>
              )}
            </div>
            <div>
              <div className={fieldLabel}>Nomor Telepon</div>
              <div className={fieldValue}>{ci?.phone || "-"}</div>
            </div>
            <div>
              <div className={fieldLabel}>Email Kontak</div>
              <div className={fieldValue} title={ci?.email || undefined}>
                {ci?.email ? <EmailText email={ci.email} /> : "-"}
              </div>
            </div>
            <div>
              <div className={fieldLabel}>Nomor TKU</div>
              <div className={ci?.nomorTKU ? fieldValue : emptyValue}>
                {ci?.nomorTKU || "Belum diisi"}
              </div>
            </div>
            <div>
              <div className={fieldLabel}>NPWP</div>
              <div className={ci?.npwp ? fieldValue : emptyValue}>{ci?.npwp || "Belum diisi"}</div>
            </div>
            <div>
              <div className={fieldLabel}>No. Referensi Klien</div>
              <div className={ci?.referenceNumber ? fieldValue : emptyValue}>
                {ci?.referenceNumber || "Belum diisi"}
              </div>
            </div>
            {paymentTerms !== undefined && (
              <div>
                <div className={fieldLabel}>Syarat Pembayaran</div>
                <div className={paymentTerms ? fieldValue : emptyValue}>
                  {paymentTerms || "Belum diisi"}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-6 px-6 py-5">
          <div>
            <div className={fieldLabel}>Lokasi Perusahaan</div>
            <div
              className={`mt-1 text-[13px] font-medium leading-[1.6] ${
                ci?.lokasi ? "text-[#374151]" : "italic text-dark-500"
              }`}
            >
              {formatAddress(ci?.lokasi) || "Belum diisi"}
            </div>
          </div>
          {shippingAlamat !== undefined && (
            <div>
              <div className={fieldLabel}>Alamat Pengiriman Barang</div>
              <div
                className={`mt-1 text-[13px] font-medium leading-[1.6] ${
                  shippingAlamat ? "text-[#374151]" : "italic text-dark-500"
                }`}
              >
                {formatAddress(shippingAlamat) || "Belum diisi"}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
