import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox"
import { useState } from "react"
import { messageCls } from "@/components/shared/SearchCombobox"
import { Combobox, ComboboxContent, ComboboxItem, ComboboxList } from "@/components/ui/combobox"
import { useCountries } from "@/features/countries/hooks"
import { ui } from "@/lib/ui"
import type { CountryRow } from "@/types/api"
import { matchCountries } from "./match"

type CountryComboboxProps = {
  // Picked ISO code, "" for none
  code: string
  onCodeChange: (code: string) => void
  triggerId: string
  triggerClassName: string
  // Trigger text when nothing matches
  fallback: string
  panelClassName?: string
  disabled?: boolean
}

// Searchable country picker, 5 rows shown.
export default function CountryCombobox({
  code,
  onCodeChange,
  triggerId,
  triggerClassName,
  fallback,
  panelClassName,
  disabled = false,
}: CountryComboboxProps) {
  const { data: countries } = useCountries()
  const [query, setQuery] = useState("")
  const all = countries ?? []
  const value = all.find((c) => c.code === code) ?? null
  const label = (c: CountryRow) => `${c.code} - ${c.name}`

  return (
    <Combobox<CountryRow>
      items={matchCountries(all, query)}
      filter={null}
      value={value}
      inputValue={query}
      disabled={disabled}
      itemToStringLabel={label}
      isItemEqualToValue={(a, b) => a.code === b.code}
      onInputValueChange={setQuery}
      onValueChange={(c) => {
        if (c) onCodeChange(c.code)
      }}
    >
      <ComboboxPrimitive.Trigger id={triggerId} className={triggerClassName}>
        <span>{value ? label(value) : fallback}</span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </ComboboxPrimitive.Trigger>
      <ComboboxContent className={panelClassName}>
        <div className="px-3 pb-2">
          <ComboboxPrimitive.Input
            placeholder="Cari negara..."
            aria-label="Cari negara"
            className={ui.fieldInput}
          />
        </div>
        <ComboboxPrimitive.Empty>
          <div className={`${messageCls} font-sans`}>Tidak ada hasil</div>
        </ComboboxPrimitive.Empty>
        <ComboboxList>
          {(c: CountryRow) => (
            <ComboboxItem key={c.code} value={c}>
              {label(c)}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
