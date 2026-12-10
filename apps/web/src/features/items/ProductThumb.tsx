import EntityLogo from "@/components/shared/EntityLogo"
import { useItemImage } from "@/features/items/hooks"

type ProductThumbProps = {
  id: number
  name: string
  imageObjectKey?: string
}

// Photo, or initials while loading.
export default function ProductThumb({ id, name, imageObjectKey }: ProductThumbProps) {
  const src = useItemImage(id, imageObjectKey)
  return <EntityLogo name={name} src={src || undefined} />
}
