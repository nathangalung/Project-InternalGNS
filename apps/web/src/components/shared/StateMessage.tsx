import type { ReactNode } from "react"

type StateMessageProps = {
  title: string
  children?: ReactNode
  action?: ReactNode
  // Full-page states get more height.
  size?: "page" | "section"
}

// Centered status block for routes.
export default function StateMessage({
  title,
  children,
  action,
  size = "section",
}: StateMessageProps) {
  const Heading = size === "page" ? "h1" : "h2"
  return (
    <div
      className={`flex flex-col items-center justify-center gap-3 p-8 text-center text-dark-600 ${
        size === "page" ? "min-h-[60vh]" : "min-h-[40vh]"
      }`}
    >
      <Heading className="text-lg font-semibold text-dark-900">{title}</Heading>
      {children && <div className="max-w-[520px] text-sm">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
