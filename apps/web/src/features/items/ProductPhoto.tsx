import { useRef, useState } from "react"
import EntityLogo from "@/components/shared/EntityLogo"
import Modal from "@/components/shared/Modal"
import { filesToAdd } from "@/features/items/gallery"
import { useAddItemImages, useItemGallery, useItemImage } from "@/features/items/hooks"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"

// Accepted photo types.
const PHOTO_ACCEPT = ".png,.jpg,.jpeg,.webp,.gif"

type ProductPhotoProps = {
  product: { id: number; name: string; imageObjectKey?: string }
}

// Cover, opens in full size.
export default function ProductPhoto({ product }: ProductPhotoProps) {
  const photo = useItemImage(product.id, product.imageObjectKey)
  const [viewing, setViewing] = useState(false)
  const cover = <EntityLogo name={product.name} src={photo || undefined} large />

  if (!photo) return cover
  return (
    <>
      <button
        type="button"
        onClick={() => setViewing(true)}
        aria-label={`Lihat foto ${product.name}`}
        className={`shrink-0 rounded-md p-0 ${ui.focusRing}`}
      >
        {cover}
      </button>
      {viewing && (
        <Modal title={product.name} onClose={() => setViewing(false)}>
          <img
            src={photo}
            alt={`Foto ${product.name}`}
            className="mx-auto mb-4 max-h-[70vh] w-auto max-w-full rounded-md object-contain"
          />
        </Modal>
      )}
    </>
  )
}

// Adds photos, several at once.
export function AddPhotoButton({ productId }: { productId: number }) {
  const { data: gallery } = useItemGallery(productId)
  const add = useAddItemImages()
  const inputRef = useRef<HTMLInputElement>(null)

  const have = gallery?.images.length ?? 0
  const max = gallery?.max ?? 0
  const full = gallery !== undefined && have >= max

  function pick(files: File[]) {
    if (files.length === 0) return
    const { take, skipped } = filesToAdd(files, have, max)
    if (skipped > 0)
      toast.info(`Maksimal ${max} foto per produk, jadi ${skipped} foto tidak ditambahkan.`)
    if (take.length > 0) add.mutate({ id: productId, files: take })
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={PHOTO_ACCEPT}
        multiple
        className="hidden"
        onChange={(e) => {
          pick([...(e.target.files ?? [])])
          e.target.value = ""
        }}
      />
      <button
        type="button"
        className={ui.btnOutline}
        disabled={add.isPending || full || gallery === undefined}
        aria-busy={add.isPending}
        onClick={() => inputRef.current?.click()}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
          <circle cx="12" cy="13" r="4" />
        </svg>
        {add.isPending ? "Mengunggah..." : `Tambah Foto (${have}/${max})`}
      </button>
    </>
  )
}
