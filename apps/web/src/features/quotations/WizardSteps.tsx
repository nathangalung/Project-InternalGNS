type WizardStepsProps = {
  steps: readonly { n: number; label: string }[]
  // Counted from 1
  current: number
}

// Phones name the current step only.
export default function WizardSteps({ steps, current }: WizardStepsProps) {
  return (
    <ol className="m-0 flex w-full list-none items-center gap-3 p-0">
      {steps.map((s, i) => {
        const active = i === current - 1
        const last = i === steps.length - 1
        return (
          <li
            key={s.n}
            aria-current={active ? "step" : undefined}
            className={`flex items-center gap-3 ${last ? "" : "flex-1"}`}
          >
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[13px] font-semibold ${
                active
                  ? "border-primary-900 bg-primary-900 text-white"
                  : "border-control bg-white text-dark-600"
              }`}
            >
              {s.n}
            </span>
            <span
              className={`text-sm ${
                active ? "font-semibold text-dark-900" : "text-dark-600 max-sm:sr-only"
              }`}
            >
              {s.label}
            </span>
            {!last && <span aria-hidden="true" className="h-px min-w-2 flex-1 bg-dark-300" />}
          </li>
        )
      })}
    </ol>
  )
}
