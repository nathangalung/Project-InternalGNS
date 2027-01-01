interface SortIconProps {
  direction?: "asc" | "desc" | null
}

export default function SortIcon({ direction }: SortIconProps) {
  return (
    <svg
      aria-hidden="true"
      width="6"
      height="10"
      viewBox="0 0 6 10"
      fill="none"
      className="shrink-0"
    >
      <path
        d="M3 0L5.598 3.5H0.402L3 0Z"
        fill={direction === "asc" ? "var(--color-primary-700)" : "var(--color-dark-400)"}
      />
      <path
        d="M3 10L0.402 6.5H5.598L3 10Z"
        fill={direction === "desc" ? "var(--color-primary-700)" : "var(--color-dark-400)"}
      />
    </svg>
  )
}
