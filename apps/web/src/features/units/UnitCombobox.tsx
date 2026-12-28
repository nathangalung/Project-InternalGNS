import type { ReactNode } from "react"
import SearchCombobox, { messageCls } from "@/components/shared/SearchCombobox"
import { useUnits } from "@/features/units/hooks"
import type { UnitRow } from "@/types/api"
import { matchUnits, unitOption } from "./match"

type UnitComboboxProps = {
  // Picked unit code, "" for none
  code: string
  onCodeChange: (code: string) => void
  query: string
  onQueryChange: (query: string) => void
  inputClassName: string
  panelClassName?: string
  inputId?: string
  placeholder?: string
  "aria-labelledby"?: string
  "aria-invalid"?: boolean
  "aria-describedby"?: string
  readOnly?: boolean
  leading?: ReactNode
}

// Unit picker, input shows picked code.
export default function UnitCombobox({
  code,
  onCodeChange,
  query,
  onQueryChange,
  ...field
}: UnitComboboxProps) {
  const { data: units } = useUnits()
  const all = units ?? []
  return (
    <SearchCombobox<UnitRow>
      items={matchUnits(all, query)}
      value={all.find((u) => u.code === code) ?? null}
      onValueChange={(u) => onCodeChange(u?.code ?? "")}
      query={query}
      onQueryChange={onQueryChange}
      itemKey={(u) => u.id}
      itemToString={(u) => u.code}
      renderItem={(u) => unitOption(u, query)}
      clearLabel="Bersihkan satuan"
      empty={<div className={messageCls}>Tidak ada hasil</div>}
      {...field}
    />
  )
}
