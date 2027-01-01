import { useId, useState } from "react"
import LoadError from "@/components/shared/LoadError"
import SearchCombobox, { messageCls } from "@/components/shared/SearchCombobox"
import { useActiveVendorOptions, useItemSearch } from "@/features/items/hooks"
import { stockText } from "@/features/items/ProductAdd/autofill"
import { useUnits } from "@/features/units/hooks"
import UnitCombobox from "@/features/units/UnitCombobox"
import { useDebouncedValue } from "@/hooks/useDebouncedValue"
import { lookupFailure } from "@/lib/lookup"
import { INLINE_LOOKUP } from "@/lib/query-client"
import type { ItemSearchHit, VendorRow } from "@/types/api"

type Aria = {
  inputId?: string
  ariaLabel?: string
  invalid?: boolean
  describedBy?: string
  className: string
}

export type PickedItem = { id: number; name: string; code?: string; defaultUnitId?: number }

// Active catalog product, stock shown.
export function ItemPicker({
  value,
  onPick,
  inputId,
  ariaLabel,
  invalid,
  describedBy,
  className,
}: Aria & { value: PickedItem | null; onPick: (item: PickedItem | null) => void }) {
  const [query, setQuery] = useState(value?.name ?? "")
  const term = useDebouncedValue(query.trim(), 250)
  const search = useItemSearch(term, { limit: 10, isActive: true }, INLINE_LOOKUP)
  const failure = lookupFailure(search)
  const hits = search.data?.hits ?? []
  const picked = value ? (hits.find((h) => h.id === value.id) ?? asHit(value)) : null
  return (
    <SearchCombobox<ItemSearchHit>
      items={hits}
      value={picked}
      onValueChange={(h) =>
        onPick(
          h ? { id: h.id, name: h.name, code: h.impaCode, defaultUnitId: h.defaultUnitId } : null,
        )
      }
      query={query}
      onQueryChange={setQuery}
      itemKey={(h) => h.id}
      itemToString={(h) => h.name}
      renderItem={(h) => (
        <span className="flex min-w-0 flex-col">
          <span>{h.impaCode ? `${h.impaCode} - ${h.name}` : h.name}</span>
          {(h.stock ?? []).length > 0 && (
            <span className="text-[13px] font-normal leading-6 text-dark-500">
              Stok: {stockText(h.stock)}
            </span>
          )}
        </span>
      )}
      inputId={inputId}
      placeholder="Cari produk atau kode IMPA..."
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      clearLabel="Bersihkan produk"
      inputClassName={className}
      status={
        failure && <LoadError message="Gagal memuat produk." {...failure} className="px-5 py-3" />
      }
      empty={
        <div className={messageCls}>
          {search.isFetching ? "Mencari produk..." : "Tidak ada hasil"}
        </div>
      }
    />
  )
}

// Picked item as hit.
function asHit(v: PickedItem): ItemSearchHit {
  return {
    id: v.id,
    name: v.name,
    impaCode: v.code,
    defaultUnitId: v.defaultUnitId,
    isActive: true,
    score: 1,
    tier: "ITEM_AUTO",
    tiers: [],
  }
}

// Unit by id.
export function UnitPicker({
  unitId,
  onPick,
  inputId,
  ariaLabel,
  invalid,
  describedBy,
  className,
}: Aria & {
  unitId: number | null
  onPick: (unit: { id: number; code: string } | null) => void
}) {
  const { data: units } = useUnits()
  const code = units?.find((u) => u.id === unitId)?.code ?? ""
  // Null shows the picked code
  const [typed, setTyped] = useState<string | null>(null)
  // A set unit replaces typed text
  const [seen, setSeen] = useState(unitId)
  if (seen !== unitId) {
    setSeen(unitId)
    if (unitId !== null) setTyped(null)
  }
  const labelId = useId()
  return (
    <>
      {ariaLabel && (
        <span id={labelId} className="sr-only">
          {ariaLabel}
        </span>
      )}
      <UnitCombobox
        code={code}
        onCodeChange={(c) => {
          const u = units?.find((x) => x.code === c)
          onPick(u ? { id: u.id, code: u.code } : null)
        }}
        query={typed ?? code}
        onQueryChange={setTyped}
        inputId={inputId}
        placeholder="Satuan"
        aria-labelledby={ariaLabel ? labelId : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        inputClassName={className}
      />
    </>
  )
}

// Active vendor search.
export function VendorPicker({
  value,
  onPick,
  onQuery,
  inputId,
  invalid,
  describedBy,
  className,
}: Aria & {
  value: { id: number; name: string } | null
  onPick: (vendor: { id: number; name: string } | null) => void
  // Typed text, picked or not
  onQuery?: (text: string) => void
}) {
  const [query, setQuery] = useState(value?.name ?? "")
  const term = useDebouncedValue(query.trim(), 250)
  const search = useActiveVendorOptions(term)
  const failure = lookupFailure(search)
  const rows = search.data?.rows ?? []
  const picked = value ? (rows.find((v) => v.id === value.id) ?? ({ ...value } as VendorRow)) : null
  return (
    <SearchCombobox<VendorRow>
      items={rows}
      value={picked}
      onValueChange={(v) => onPick(v ? { id: v.id, name: v.name } : null)}
      query={query}
      onQueryChange={(text) => {
        setQuery(text)
        onQuery?.(text)
      }}
      itemKey={(v) => v.id}
      itemToString={(v) => v.name}
      inputId={inputId}
      placeholder="Cari vendor aktif..."
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      clearLabel="Bersihkan vendor"
      inputClassName={className}
      status={
        failure && <LoadError message="Gagal memuat vendor." {...failure} className="px-5 py-3" />
      }
      empty={
        <div className={messageCls}>
          {search.isFetching ? "Mencari vendor..." : "Tidak ada hasil"}
        </div>
      }
    />
  )
}
