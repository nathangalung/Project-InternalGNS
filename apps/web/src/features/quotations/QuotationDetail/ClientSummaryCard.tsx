import EmailText from "@/components/shared/EmailText"
import EntityLink from "@/components/shared/EntityLink"
import CountryName from "@/features/countries/CountryName"
import type { ClientCard } from "@/features/quotations/types"
import { formatAddress } from "@/lib/format"
import { linkAction, ui } from "@/lib/ui"
import Fact, { Unset } from "../Fact"

type ClientSummaryCardProps = {
  clientName: string
  // Links the name when set
  clientId?: number
  clientCard?: ClientCard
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

const contactLine = "text-sm text-dark-700"

// Client header card.
export default function ClientSummaryCard({
  clientName,
  clientId,
  clientCard: ci,
  onChangeContact,
  contactLabel = "Narahubung",
  onChangeClient,
  clientNote,
  paymentTerms,
}: ClientSummaryCardProps) {
  return (
    <section>
      <h2 className={`${ui.sectionTitle} mb-3`}>Ringkasan Klien</h2>
      <div className={`${ui.panel} flex flex-col gap-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-48">
            <div className="text-base font-semibold text-dark-900">
              <EntityLink kind="client" id={clientId} tone="name">
                {clientName}
              </EntityLink>
            </div>
            <div className="text-sm text-dark-600">
              <CountryName code={ci?.country} />
            </div>
            {clientNote && <p className="mt-2 text-[13px] text-dark-600">{clientNote}</p>}
          </div>
          {onChangeClient && (
            <button type="button" onClick={onChangeClient} className={ui.btnOutline}>
              Ganti Klien
            </button>
          )}
        </div>

        {/* A TKU fits on 1 line. */}
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13.5rem),1fr))] gap-x-6 gap-y-4">
          <Fact
            label={contactLabel}
            more={
              <>
                {ci?.phone && <dd className={contactLine}>{ci.phone}</dd>}
                {ci?.email && (
                  <dd className={contactLine} title={ci.email}>
                    <EmailText email={ci.email} />
                  </dd>
                )}
                {onChangeContact && (
                  <dd>
                    <button type="button" onClick={onChangeContact} className={linkAction}>
                      Ganti {contactLabel}
                    </button>
                  </dd>
                )}
              </>
            }
          >
            {ci?.contactName || <Unset />}
          </Fact>
          <Fact label="Alamat Klien">{formatAddress(ci?.address) || <Unset />}</Fact>
          <Fact label="NPWP">{ci?.npwp || <Unset />}</Fact>
          <Fact label="Nomor TKU">{ci?.tkuId || <Unset />}</Fact>
          {ci?.referenceNumber && <Fact label="No. Referensi Klien">{ci.referenceNumber}</Fact>}
          {paymentTerms !== undefined && (
            <Fact label="Syarat Pembayaran">{paymentTerms || <Unset />}</Fact>
          )}
        </dl>
      </div>
    </section>
  )
}
