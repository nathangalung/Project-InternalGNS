import { ApiError, uploadAsset } from "@/lib/api-client"
import type { PresignUpload } from "@/types/api"

// Retries a 409 clash, fresh presign.
export async function uploadWithFreshKey(
  presign: () => Promise<PresignUpload>,
  file: File,
  retryDelayMs = 1000,
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const { uploadUrl, objectKey } = await presign()
    try {
      await uploadAsset(uploadUrl, file)
      return objectKey
    } catch (err) {
      if (attempt > 0 || !(err instanceof ApiError) || err.status !== 409) throw err
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
    }
  }
}
