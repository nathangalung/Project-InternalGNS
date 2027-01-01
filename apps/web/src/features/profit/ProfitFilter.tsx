import { useId, useState } from "react"
import FilterFooter from "@/components/shared/FilterFooter"
import LoadError from "@/components/shared/LoadError"
import Modal from "@/components/shared/Modal"
import SearchCombobox, { messageCls } from "@/components/shared/SearchCombobox"
import { useClientSearch } from "@/features/clients/hooks"
import { useDebouncedValue } from "@/hooks/useDebouncedValue"
import { rangeError } from "@/lib/date-range"
import { focusInvalid } from "@/lib/focus-invalid"
import { lookupFailure } from "@/lib/lookup"
import { INLINE_LOOKUP } from "@/lib/query-client"
import { chip, ui } from "@/lib/ui"
import type { ClientSearchHit } from "@/types/api"
import { PROFIT_FILTERS, type ProfitFilterValues } from "./list-search"

type ProfitFilterProps = {
  initialValues: ProfitFilterValues
  // Picked client's name
  clientName?: string
  onApply: (filters: ProfitFilterValues) => void
  onClose: () => void
}

const LABELS: { value: ProfitFilterValues["label"]; label: string }[] = [
  { value: "all", label: "Semua" },
  { value: "actual", label: "Aktual" },
  { value: "estimate", label: "Estimasi" },
]

// Laporan Laba filters.
export default function ProfitFilter({
  initialValues,
  clientName,
  onApply,
  onClose,
}: ProfitFilterProps) {
  const [f, setF] = useState<ProfitFilterValues>(initialValues)
  const [client, setClient] = useState<ClientSearchHit | null>(
    initialValues.clientId && clientName
      ? ({ companyId: initialValues.clientId, companyName: clientName } as ClientSearchHit)
      : null,
  )
  const [query, setQuery] = useState(client?.companyName ?? "")
  const debounced = useDebouncedValue(query.trim(), 250)
  const search = useClientSearch(debounced, { limit: 10 }, INLINE_LOOKUP)
  const failure = lookupFailure(search)
  const [tried, setTried] = useState(false)
  const unpicked = query.trim() !== "" && client === null
  const range = tried ? rangeError(f.dateFrom, f.dateTo) : null
  const id = useId()
  const dirty = JSON.stringify(f) !== JSON.stringify(PROFIT_FILTERS)

  return (
    <Modal
      title="Filter Laporan Laba"
      onClose={onClose}
      footer={
        <FilterFooter
          onReset={() => {
            setF(PROFIT_FILTERS)
            setClient(null)
            setQuery("")
          }}
          canReset={dirty || query !== ""}
          onCancel={onClose}
          onApply={() => {
            setTried(true)
            // Typed text alone filters nothing
            if (unpicked || rangeError(f.dateFrom, f.dateTo)) return focusInvalid()
            onApply(f)
            onClose()
          }}
        />
      }
    >
      <div className={`${ui.modalSection} ${ui.row2}`}>
        <div className={ui.field}>
          <label htmlFor={`${id}-from`} className={ui.fieldLabel}>
            Dari Tanggal PO
          </label>
          <input
            id={`${id}-from`}
            type="date"
            className={`${ui.fieldInput} font-sans`}
            value={f.dateFrom}
            onChange={(e) => {
              setF((p) => ({ ...p, dateFrom: e.target.value }))
              setTried(false)
            }}
          />
        </div>
        <div className={ui.field}>
          <label htmlFor={`${id}-to`} className={ui.fieldLabel}>
            Sampai Tanggal PO
          </label>
          <input
            id={`${id}-to`}
            type="date"
            className={`${ui.fieldInput} font-sans`}
            value={f.dateTo}
            aria-invalid={range ? true : undefined}
            aria-describedby={range ? `${id}-range` : undefined}
            onChange={(e) => {
              setF((p) => ({ ...p, dateTo: e.target.value }))
              setTried(false)
            }}
          />
          {range && (
            <p id={`${id}-range`} role="alert" className={`m-0 ${ui.fieldError}`}>
              {range}
            </p>
          )}
        </div>
      </div>

      <div className={ui.modalSection}>
        <label htmlFor={`${id}-client`} className={`block ${ui.modalSectionHeading}`}>
          Klien
        </label>
        <SearchCombobox<ClientSearchHit>
          items={search.data ?? []}
          value={client}
          onValueChange={(c) => {
            setClient(c)
            setF((p) => ({ ...p, clientId: c?.companyId ?? null }))
          }}
          query={query}
          onQueryChange={setQuery}
          itemKey={(c) => c.companyId}
          itemToString={(c) => c.companyName}
          inputId={`${id}-client`}
          placeholder="Ketik nama klien..."
          clearLabel="Bersihkan klien"
          aria-invalid={(tried && unpicked) || undefined}
          aria-describedby={tried && unpicked ? `${id}-client-error` : undefined}
          inputClassName={`${ui.fieldInput} pr-9! font-sans`}
          panelClassName="max-h-[200px] border-dark-200 py-1"
          status={
            failure && (
              <LoadError message="Gagal memuat klien." {...failure} className="px-5 py-3" />
            )
          }
          empty={<div className={messageCls}>Tidak ada hasil</div>}
        />
        {tried && unpicked && (
          <p id={`${id}-client-error`} role="alert" className={`mt-1 mb-0 ${ui.fieldError}`}>
            Pilih klien dari daftar.
          </p>
        )}
      </div>

      <div className={ui.modalSection}>
        <div id={`${id}-label`} className={ui.modalSectionHeading}>
          Status Laba
        </div>
        <fieldset
          aria-labelledby={`${id}-label`}
          className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0"
        >
          {LABELS.map((l) => (
            <button
              key={l.value}
              type="button"
              aria-pressed={f.label === l.value}
              onClick={() => setF((p) => ({ ...p, label: l.value }))}
              className={chip(f.label === l.value)}
            >
              {l.label}
            </button>
          ))}
        </fieldset>
      </div>
    </Modal>
  )
}
