import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

type RowsPerPageMenuProps = {
  value: number
  options: readonly number[]
  onChange: (n: number) => void
  // Trigger look differs per table
  triggerClassName: string
  panelClassName?: string
  rowClassName?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

// "N Baris" menu, opens above trigger.
export default function RowsPerPageMenu({
  value,
  options,
  onChange,
  triggerClassName,
  panelClassName,
  rowClassName,
  open,
  onOpenChange,
}: RowsPerPageMenuProps) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      {/* Wrapper keeps wrapped label sizing stable */}
      <div className="inline-block">
        <DropdownMenuTrigger className={triggerClassName}>
          {value} Baris
          <svg aria-hidden="true" width="10" height="6" viewBox="0 0 10 6" fill="none">
            <path
              d="M1 1L5 5L9 1"
              stroke="var(--color-dark-600)"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </DropdownMenuTrigger>
      </div>
      <DropdownMenuContent side="top" className={panelClassName}>
        <DropdownMenuRadioGroup value={value}>
          {options.map((n) => (
            <DropdownMenuRadioItem
              key={n}
              value={n}
              onClick={() => onChange(n)}
              className={rowClassName}
            >
              <span
                className={`text-[13px] leading-6 ${
                  n === value ? "font-semibold text-primary-700" : "font-normal text-dark-600"
                }`}
              >
                {n} Baris
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
