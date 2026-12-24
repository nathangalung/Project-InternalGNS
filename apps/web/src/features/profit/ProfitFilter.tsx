import { useId, useState } from "react"
import FilterFooter from "@/components/shared/FilterFooter"
import Modal from "@/components/shared/Modal"
import SearchCombobox, { messageCls } from "@/components/shared/SearchCombobox"
import { useClientSearch } from "@/features/clients/hooks"
import { useDebouncedValue } from "@/hooks/useDebouncedValue"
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
  const { data: hits } = useClientSearch(debounced, { limit: 10 }, INLINE_LOOKUP)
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
          canReset={dirty}
          onCancel={onClose}
          onApply={() => {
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
            onChange={(e) => setF((p) => ({ ...p, dateFrom: e.target.value }))}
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
            onChange={(e) => setF((p) => ({ ...p, dateTo: e.target.value }))}
          />
        </div>
      </div>

      <div className={ui.modalSection}>
        <label htmlFor={`${id}-client`} className={`block ${ui.modalSectionHeading}`}>
          Klien
        </label>
        <SearchCombobox<ClientSearchHit>
          items={hits ?? []}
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
          inputClassName={`${ui.fieldInput} font-sans`}
          panelClassName="max-h-[200px] border-[rgba(204,195,216,0.4)] py-1"
          empty={<div className={messageCls}>Tidak ada hasil</div>}
        />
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
