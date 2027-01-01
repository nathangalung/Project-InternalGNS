import { useRef } from "react"
import EntityLogo from "@/components/shared/EntityLogo"
import { ui } from "@/lib/ui"

type LogoUploadProps = {
  name: string
  src?: string
  // Record noun, lower case ("klien").
  noun: string
  canEdit: boolean
  onPick: (file: File) => void
}

// Record logo, editors click to replace.
export default function LogoUpload({ name, src, noun, canEdit, onPick }: LogoUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const logo = <EntityLogo name={name} src={src} large />
  if (!canEdit) return logo
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        tabIndex={-1}
        aria-label={`Pilih logo ${noun}`}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) onPick(file)
          e.target.value = ""
        }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        title="Ganti logo"
        aria-label={`Ganti logo ${noun}`}
        className={`relative shrink-0 rounded-md p-0 ${ui.focusRing}`}
      >
        {logo}
        <span className="absolute -bottom-1.5 -right-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-dark-300 bg-white text-dark-700">
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
            <circle cx="12" cy="13" r="3.5" />
          </svg>
        </span>
      </button>
    </>
  )
}
