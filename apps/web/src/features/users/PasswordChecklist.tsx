import { PASSWORD_RULES, PASSWORD_TOO_LONG_MESSAGE, passwordTooLong } from "./password"

type PasswordChecklistProps = {
  value: string
  // Target for aria-describedby.
  id?: string
  // Show even when empty.
  alwaysShow?: boolean
}

export default function PasswordChecklist({
  value,
  id,
  alwaysShow = false,
}: PasswordChecklistProps) {
  if (!alwaysShow && value.length === 0) return null

  return (
    <div id={id} className="mt-2.5">
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {PASSWORD_RULES.map((rule) => {
          const ok = rule.test(value)
          return (
            <li
              key={rule.key}
              className={`flex items-center gap-2 text-[13px] transition-colors duration-150 ${
                ok ? "text-emerald-700" : "text-dark-600"
              }`}
            >
              {ok ? (
                <svg
                  aria-hidden="true"
                  width="12"
                  height="12"
                  viewBox="0 0 14 11"
                  fill="none"
                  className="shrink-0"
                >
                  <path
                    d="M1 5.5L4.5 9L13 1"
                    stroke="var(--color-emerald-500)"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : (
                <svg
                  aria-hidden="true"
                  width="12"
                  height="12"
                  viewBox="0 0 14 14"
                  fill="none"
                  className="shrink-0"
                >
                  <line
                    x1="3"
                    y1="7"
                    x2="11"
                    y2="7"
                    stroke="var(--color-dark-300)"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              )}
              {rule.label}
            </li>
          )
        })}
      </ul>
      {passwordTooLong(value) && (
        <p role="alert" className="mt-1.5 text-[13px] font-medium text-error">
          {PASSWORD_TOO_LONG_MESSAGE}
        </p>
      )}
    </div>
  )
}
