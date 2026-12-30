import type { ReactNode } from "react"
import { ui } from "@/lib/ui"

// Input props that announce an error.
export function errorProps(id: string, error?: string) {
  return {
    id,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${id}-error` : undefined,
  } as const
}

// Label, input, message.
export default function Field({
  id,
  label,
  required,
  hint,
  error,
  children,
}: {
  id: string
  label: string
  required?: boolean
  hint?: string
  error?: string
  children: ReactNode
}) {
  return (
    <div className={ui.field}>
      <label htmlFor={id} className={ui.fieldLabel}>
        {label} {required && <span className="text-primary-700">*</span>}
      </label>
      {children}
      {hint && <p className="m-0 text-[12px] text-dark-500">{hint}</p>}
      {error && (
        <p id={`${id}-error`} className={ui.fieldError}>
          {error}
        </p>
      )}
    </div>
  )
}
