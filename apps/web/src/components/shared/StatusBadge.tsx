import type { CSSProperties, ReactNode } from "react"

interface StatusBadgeProps {
  bg: string
  color: string
  minWidth?: number
  children: ReactNode
}

export default function StatusBadge({ bg, color, minWidth, children }: StatusBadgeProps) {
  // Status colours stay inline, runtime values.
  const style: CSSProperties = { background: bg, color, minWidth }
  return (
    <span
      className="inline-flex items-center justify-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-caption font-medium"
      style={style}
    >
      {children}
    </span>
  )
}
