import { Autocomplete as AutocompletePrimitive } from "@base-ui/react/autocomplete"
import { cn, type WithClassName } from "@/lib/class-names"
import { dropdown, field } from "@/lib/ui"

// Free-text field with catalog suggestions.

const Autocomplete = AutocompletePrimitive.Root
const AutocompleteList = AutocompletePrimitive.List

function AutocompleteInput({
  className,
  ...props
}: WithClassName<AutocompletePrimitive.Input.Props>) {
  return (
    <AutocompletePrimitive.Input
      data-slot="autocomplete-input"
      className={cn(field().input(), className)}
      {...props}
    />
  )
}

type PositionProps = Pick<
  AutocompletePrimitive.Positioner.Props,
  "align" | "alignOffset" | "side" | "sideOffset" | "collisionAvoidance"
>

// Panel stays under its field.
const stayBelow = { side: "none" } as const

function AutocompleteContent({
  className,
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  collisionAvoidance = stayBelow,
  ...props
}: WithClassName<AutocompletePrimitive.Popup.Props> & PositionProps) {
  return (
    <AutocompletePrimitive.Portal>
      <AutocompletePrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        collisionAvoidance={collisionAvoidance}
        className="z-[110]"
      >
        <AutocompletePrimitive.Popup
          data-slot="autocomplete-content"
          className={cn(
            dropdown({ placement: "floating" }).panel(),
            "max-h-(--available-height) w-(--anchor-width) origin-(--transform-origin) overflow-y-auto outline-none",
            className,
          )}
          {...props}
        />
      </AutocompletePrimitive.Positioner>
    </AutocompletePrimitive.Portal>
  )
}

// Suggestion row, highlight on hover.
function AutocompleteItem({
  className,
  ...props
}: WithClassName<AutocompletePrimitive.Item.Props>) {
  return (
    <AutocompletePrimitive.Item
      data-slot="autocomplete-item"
      className={cn(dropdown().item(), "outline-none data-highlighted:bg-dark-100", className)}
      {...props}
    />
  )
}

export { Autocomplete, AutocompleteContent, AutocompleteInput, AutocompleteItem, AutocompleteList }
