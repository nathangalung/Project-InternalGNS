import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox"
import { CheckIcon } from "@/components/document/icons"
import { cn, type WithClassName } from "@/lib/class-names"
import { dropdown } from "@/lib/ui"

// Search picker, filter={null} for server search.

const Combobox = ComboboxPrimitive.Root

// Never flip above, shrink and scroll instead.
const stayBelow = { side: "none" } as const

type PositionProps = Pick<
  ComboboxPrimitive.Positioner.Props,
  "align" | "alignOffset" | "side" | "sideOffset" | "collisionAvoidance" | "anchor"
>

function ComboboxContent({
  className,
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  collisionAvoidance = stayBelow,
  anchor,
  ...props
}: WithClassName<ComboboxPrimitive.Popup.Props> & PositionProps) {
  return (
    <ComboboxPrimitive.Portal>
      <ComboboxPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        collisionAvoidance={collisionAvoidance}
        anchor={anchor}
        className="z-[110]"
      >
        <ComboboxPrimitive.Popup
          data-slot="combobox-content"
          className={cn(
            dropdown({ placement: "floating" }).panel(),
            "max-h-(--available-height) w-(--anchor-width) origin-(--transform-origin) overflow-y-auto outline-none",
            className,
          )}
          {...props}
        />
      </ComboboxPrimitive.Positioner>
    </ComboboxPrimitive.Portal>
  )
}

function ComboboxList({ className, ...props }: WithClassName<ComboboxPrimitive.List.Props>) {
  return <ComboboxPrimitive.List data-slot="combobox-list" className={className} {...props} />
}

// Option row, bold when chosen.
function ComboboxItem({
  className,
  children,
  ...props
}: WithClassName<ComboboxPrimitive.Item.Props>) {
  const dropdownClasses = dropdown()
  return (
    <ComboboxPrimitive.Item
      data-slot="combobox-item"
      className={cn(
        dropdownClasses.item(),
        "group outline-none data-highlighted:bg-dark-100",
        className,
      )}
      {...props}
    >
      <span
        className={cn(
          dropdownClasses.label(),
          "group-data-selected:font-semibold group-data-selected:text-primary-700",
        )}
      >
        {children}
      </span>
      <ComboboxPrimitive.ItemIndicator className="flex flex-shrink-0">
        <CheckIcon />
      </ComboboxPrimitive.ItemIndicator>
    </ComboboxPrimitive.Item>
  )
}

export { Combobox, ComboboxContent, ComboboxItem, ComboboxList }
