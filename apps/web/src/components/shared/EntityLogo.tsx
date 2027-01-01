import { logoBackground } from "@/lib/avatar"

function initials(name: string): string {
  const parts = name
    .replace(/^PT\.?\s+/i, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return "?"
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

type EntityLogoProps = {
  name: string
  // Image URL, else initials
  src?: string
  // Detail header size
  large?: boolean
}

export default function EntityLogo({ name, src, large = false }: EntityLogoProps) {
  const size = large ? "h-14 w-14" : "h-9 w-9"
  if (src) {
    return (
      <img
        src={src}
        alt=""
        className={`${size} shrink-0 rounded-md border border-dark-200 bg-white object-cover`}
      />
    )
  }
  return (
    // Background is hashed per name.
    <div
      className={`flex ${size} shrink-0 items-center justify-center rounded-md font-semibold text-white ${large ? "text-lg" : "text-caption"}`}
      style={{ background: logoBackground(name) }}
    >
      {initials(name)}
    </div>
  )
}
