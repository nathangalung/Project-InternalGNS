import { ui } from "@/lib/ui"

type LoadErrorProps = {
  message: string
  onRetry: () => void
  // A retry is in flight
  retrying?: boolean
  className?: string
}

// Inline retry, keeps the form mounted.
export default function LoadError({
  message,
  onRetry,
  retrying = false,
  className = "",
}: LoadErrorProps) {
  return (
    <div
      role="alert"
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-error ${className}`}
    >
      <span>{message}</span>
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onRetry}
        disabled={retrying}
        className={`rounded-sm font-semibold text-primary-700 underline-offset-2 hover:underline disabled:cursor-wait disabled:opacity-60 ${ui.focusRing}`}
      >
        {retrying ? "Memuat..." : "Coba Lagi"}
      </button>
    </div>
  )
}
