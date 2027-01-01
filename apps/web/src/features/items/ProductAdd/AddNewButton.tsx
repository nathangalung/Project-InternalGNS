import { ui } from "@/lib/ui"

export function AddNewButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div className="mt-1 flex justify-end border-t border-dark-200 pt-1">
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
        className={`inline-flex items-center gap-1 rounded-sm px-5 py-1 text-[13px] font-semibold text-primary-700 ${ui.focusRing}`}
      >
        <svg
          aria-hidden="true"
          width="9"
          height="9"
          viewBox="0 0 9 9"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <line
            x1="4.5"
            y1="1"
            x2="4.5"
            y2="8"
            stroke="var(--color-primary-700)"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <line
            x1="1"
            y1="4.5"
            x2="8"
            y2="4.5"
            stroke="var(--color-primary-700)"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
        {label}
      </button>
    </div>
  )
}
