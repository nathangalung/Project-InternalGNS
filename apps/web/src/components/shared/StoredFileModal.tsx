import { useQuery } from "@tanstack/react-query"
import FilePreviewModal from "@/components/shared/FilePreviewModal"
import { apiRequest, downloadFile } from "@/lib/api-client"
import { errorMessage } from "@/lib/errors"
import { fileNameFromUrl } from "@/lib/file-preview"
import { toast } from "@/lib/toast"
import type { PresignDownload } from "@/types/api"

type StoredFileModalProps = {
  title: string
  // The download-url route
  path: string
  onClose: () => void
}

// Shows a stored file.
export default function StoredFileModal({ title, path, onClose }: StoredFileModalProps) {
  const address = useQuery({
    queryKey: ["file-address", path],
    queryFn: () => apiRequest<PresignDownload>({ path }),
    // A replaced file moves.
    gcTime: 0,
    throwOnError: false,
  })

  async function download() {
    try {
      const found = address.data ?? (await address.refetch({ throwOnError: true })).data
      if (found) await downloadFile(found.downloadUrl, fileNameFromUrl(found.downloadUrl))
    } catch (err) {
      toast.error(errorMessage(err, "Gagal mengunduh berkas."))
    }
  }

  return (
    <FilePreviewModal
      title={title}
      fileName={fileNameFromUrl(address.data?.downloadUrl)}
      address={address}
      onDownload={() => void download()}
      onClose={onClose}
    />
  )
}
