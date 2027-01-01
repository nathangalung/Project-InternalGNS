import { useId } from "react"
import { ui } from "@/lib/ui"

type StatusSwitchProps = {
  label: string
  // What turning it off does
  hint?: string
  on: boolean
  onChange: (on: boolean) => void
  disabled?: boolean
}

// Active switch of a master record.
export default function StatusSwitch({
  label,
  hint,
  on,
  onChange,
  disabled = false,
}: StatusSwitchProps) {
  const id = useId()
  return (
    <div className="flex items-start gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        disabled={disabled}
        onClick={() => onChange(!on)}
        className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors duration-200 motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-60 ${ui.focusRing} ${
          on ? "bg-primary-700" : "bg-dark-300"
        }`}
      >
        <span
          className={`absolute top-1 h-4 w-4 rounded-full bg-white transition-[left] duration-200 motion-reduce:transition-none ${
            on ? "left-6" : "left-1"
          }`}
        />
      </button>
      <div className="min-w-0 pt-0.5">
        <div id={id} className={ui.fieldLabel}>
          {label}
        </div>
        {hint && (
          <p id={`${id}-hint`} className="m-0 mt-1 text-[13px] leading-5 text-dark-600">
            {hint}
          </p>
        )}
      </div>
    </div>
  )
}
