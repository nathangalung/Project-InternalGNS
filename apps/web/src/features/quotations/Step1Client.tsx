import LoadError from "@/components/shared/LoadError"
import PageButtons from "@/components/shared/PageButtons"
import CountryName from "@/features/countries/CountryName"
import { formatPhone } from "@/lib/format"
import type { LookupFailure } from "@/lib/lookup"
import { ui } from "@/lib/ui"
import type { ContactRow } from "@/types/api"
import ContactCompletion from "./ContactCompletion"
import { wizardClasses } from "./wizard-styles"

const radioBase =
  "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors"
const radioIdle = "border-control"
const radioSelected = "border-primary-700"
const radioDot = "h-2.5 w-2.5 rounded-full bg-primary-700"
const list = "overflow-hidden rounded-lg border border-dark-200 bg-white"

// A picked row turns pale blue.
function optionRow(selected: boolean, locked: boolean): string {
  return `flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${ui.focusRingInset} ${
    selected ? "bg-primary-50" : locked ? "" : "hover:bg-dark-50"
  } ${locked ? "cursor-default" : ""}`
}

export interface Client {
  id: string
  name: string
  contactName: string
  country: string
  phone?: string
  email?: string
  tkuId?: string
  npwp?: string
  address?: string
}

type Step1ClientProps = {
  search: string
  setSearch: (s: string) => void
  filteredClients: Client[]
  selectedClient: string
  setSelectedClient: (id: string) => void
  // Offers Tambah Klien Baru
  setShowClientAdd?: (show: boolean) => void
  contacts?: ContactRow[]
  selectedContactId?: number | undefined
  setSelectedContactId?: (id: number | undefined) => void
  // Edit mode: the stored client only
  lockClient?: boolean
  // Edit mode: opens Ganti Klien
  onChangeClient?: () => void
  // Edit mode: header held elsewhere
  contactReadOnly?: boolean
  // False inside a dialog.
  heading?: boolean
  // Failed client lookup
  clientsFailure?: LookupFailure | null
  // Add mode pages the list
  picker?: {
    page: number
    pages: number
    from: number
    to: number
    total: number
    onPage: (p: number) => void
  }
}

export default function Step1Client({
  search,
  setSearch,
  filteredClients,
  selectedClient,
  setSelectedClient,
  setShowClientAdd,
  contacts = [],
  selectedContactId,
  setSelectedContactId,
  lockClient = false,
  onChangeClient,
  contactReadOnly = false,
  heading = true,
  clientsFailure = null,
  picker,
}: Step1ClientProps) {
  const picked = contacts.find((c) => c.id === selectedContactId)
  return (
    <div className={wizardClasses.stepContent}>
      {heading && (
        <div className={wizardClasses.sectionHeader}>
          <h2 className={ui.sectionTitle}>Pilih Klien</h2>
          {lockClient && onChangeClient && (
            <button
              type="button"
              className={`${ui.btnOutline} max-sm:w-full`}
              onClick={onChangeClient}
            >
              Ganti Klien
            </button>
          )}
          {!lockClient && setShowClientAdd && (
            <button
              type="button"
              className={`${ui.btnOutline} max-sm:w-full`}
              onClick={() => setShowClientAdd(true)}
            >
              <svg
                aria-hidden="true"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
              Tambah Klien Baru
            </button>
          )}
        </div>
      )}

      {!lockClient && (
        <div className="relative w-full">
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-dark-500"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.35-4.35" />
          </svg>
          <input
            className={ui.searchInput}
            type="text"
            placeholder="Cari nama perusahaan atau nama narahubung..."
            aria-label="Cari klien"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      )}

      {clientsFailure && <LoadError message="Gagal memuat daftar klien." {...clientsFailure} />}

      {(filteredClients.length > 0 || (picker && picker.total > 0)) && (
        <div className={list}>
          <div className="divide-y divide-dark-200">
            {filteredClients.map((client) => {
              const isSelected = client.id === selectedClient
              return (
                <button
                  key={client.id}
                  type="button"
                  aria-pressed={isSelected}
                  disabled={lockClient}
                  className={optionRow(isSelected, lockClient)}
                  onClick={() => setSelectedClient(client.id)}
                >
                  <span className={`${radioBase} ${isSelected ? radioSelected : radioIdle}`}>
                    {isSelected && <span className={radioDot} />}
                  </span>
                  <span className="min-w-0 flex-1 text-sm font-medium text-dark-900 [overflow-wrap:anywhere]">
                    {client.name}
                  </span>
                  <span className="text-[13px] text-dark-600">
                    <CountryName code={client.country} />
                  </span>
                </button>
              )
            })}
          </div>
          {picker && !lockClient && picker.total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-dark-200 px-4 py-3">
              <span className="text-[13px] text-dark-600">
                Menampilkan {picker.from}-{picker.to} dari {picker.total} klien
              </span>
              <PageButtons
                currentPage={picker.page}
                totalPages={picker.pages}
                onPage={picker.onPage}
              />
            </div>
          )}
        </div>
      )}

      {selectedClient && contacts.length > 0 && setSelectedContactId && (
        <div>
          <h3 className={`${ui.sectionTitle} mb-3`}>Pilih Narahubung</h3>
          <div className={`${list} divide-y divide-dark-200`}>
            {contacts.map((c) => {
              const isSelected = c.id === selectedContactId
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedContactId?.(c.id)}
                  aria-pressed={isSelected}
                  disabled={contactReadOnly}
                  className={optionRow(isSelected, contactReadOnly)}
                >
                  <span className={`${radioBase} ${isSelected ? radioSelected : radioIdle}`}>
                    {isSelected && <span className={radioDot} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-dark-900">
                      {c.name}
                      {c.title && (
                        <span className="ml-2 text-[13px] font-normal text-dark-600">
                          {c.title}
                        </span>
                      )}
                    </span>
                    {c.phone || c.email ? (
                      <span className="block text-[13px] text-dark-600 [overflow-wrap:anywhere]">
                        {[formatPhone(c.dialCode, c.phone), c.email].filter(Boolean).join(" · ")}
                      </span>
                    ) : (
                      <span className="block text-[13px] text-accent-800">
                        Belum ada email atau nomor telepon
                      </span>
                    )}
                  </span>
                </button>
              )
            })}
          </div>
          {picked && !picked.email && !picked.phone && !contactReadOnly && (
            <ContactCompletion key={picked.id} clientId={Number(selectedClient)} contact={picked} />
          )}
        </div>
      )}
    </div>
  )
}
