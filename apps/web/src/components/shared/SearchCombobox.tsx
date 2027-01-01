import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox"
import { type ReactNode, useState } from "react"
import { Combobox, ComboboxContent, ComboboxItem, ComboboxList } from "@/components/ui/combobox"
import { ui } from "@/lib/ui"

type SearchComboboxProps<T> = {
  // Matches for the query, already filtered
  items: T[]
  value: T | null
  onValueChange: (item: T | null) => void
  query: string
  onQueryChange: (query: string) => void
  itemKey: (item: T) => string | number
  // Input text once an item is picked
  itemToString: (item: T) => string
  renderItem?: (item: T) => ReactNode
  inputClassName: string
  inputId?: string
  placeholder?: string
  "aria-label"?: string
  "aria-labelledby"?: string
  "aria-invalid"?: boolean
  "aria-describedby"?: string
  readOnly?: boolean
  // Icon inside the field, absolutely placed
  leading?: ReactNode
  // Clear button label, omit for none
  clearLabel?: string
  panelClassName?: string
  // No-match content
  empty: ReactNode
  // Loading content, announced politely
  status?: ReactNode
  // Open state, when caller owns it
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

// Caller filters, Base UI filter is off.
export default function SearchCombobox<T>({
  items,
  value,
  onValueChange,
  query,
  onQueryChange,
  itemKey,
  itemToString,
  renderItem = itemToString,
  inputClassName,
  inputId,
  placeholder,
  readOnly = false,
  leading,
  clearLabel,
  panelClassName,
  empty,
  status,
  open: openProp,
  onOpenChange,
  ...aria
}: SearchComboboxProps<T>) {
  const [ownOpen, setOwnOpen] = useState(false)
  const open = openProp ?? ownOpen
  const setOpen = (next: boolean) => {
    if (openProp === undefined) setOwnOpen(next)
    onOpenChange?.(next)
  }
  const shown = open && !readOnly && query.length > 0

  return (
    <Combobox<T>
      items={items}
      filter={null}
      value={value}
      inputValue={query}
      open={shown}
      readOnly={readOnly}
      itemToStringLabel={itemToString}
      isItemEqualToValue={(a, b) => itemKey(a) === itemKey(b)}
      onOpenChange={(next, details) => {
        // A picked value stays closed on click.
        if (next && value !== null && details.reason === "input-press") return
        setOpen(next)
      }}
      onInputValueChange={(text, details) => {
        if (details.reason !== "input-change") return
        onQueryChange(text)
        if (value !== null) onValueChange(null)
        setOpen(true)
      }}
      onValueChange={(item, details) => {
        // Keep pick, let Escape close modal.
        if (details.reason === "escape-key") {
          details.cancel()
          details.allowPropagation()
          return
        }
        onValueChange(item)
        if (item !== null) onQueryChange(itemToString(item))
        setOpen(false)
      }}
    >
      <div className="relative">
        {leading}
        <ComboboxPrimitive.Input
          id={inputId}
          className={inputClassName}
          placeholder={placeholder}
          {...aria}
        />
        {clearLabel && !readOnly && query && (
          <button
            type="button"
            onClick={() => {
              onQueryChange("")
              onValueChange(null)
              setOpen(false)
            }}
            title="Bersihkan"
            aria-label={clearLabel}
            className={`absolute right-2.5 top-1/2 flex -translate-y-1/2 items-center rounded-sm p-[5px] text-dark-500 ${ui.focusRing}`}
          >
            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 14 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <line x1="1" y1="1" x2="13" y2="13" />
              <line x1="13" y1="1" x2="1" y2="13" />
            </svg>
          </button>
        )}
      </div>
      <ComboboxContent className={panelClassName}>
        <ComboboxPrimitive.Status>{status}</ComboboxPrimitive.Status>
        {!status && <ComboboxPrimitive.Empty>{empty}</ComboboxPrimitive.Empty>}
        <ComboboxList>
          {(item: T) => (
            <ComboboxItem key={itemKey(item)} value={item}>
              {renderItem(item)}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}

// Status and no-match row.
export const messageCls = "px-5 py-3 text-center text-[13px] text-dark-600"
