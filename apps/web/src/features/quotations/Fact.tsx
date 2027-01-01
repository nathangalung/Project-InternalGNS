import type { ReactNode } from "react"

type FactProps = {
  label: string
  children: ReactNode
  // Lines under the value
  more?: ReactNode
}

// Labelled value inside a dl.
export default function Fact({ label, children, more }: FactProps) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-dark-600">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium text-dark-900 [overflow-wrap:break-word]">
        {children}
      </dd>
      {more}
    </div>
  )
}

// A value nobody filled yet.
export function Unset({ children = "Belum diisi" }: { children?: string }) {
  return <span className="font-normal text-dark-600">{children}</span>
}
