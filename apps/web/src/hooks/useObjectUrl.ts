import { useEffect, useState } from "react"
import { fetchObjectUrl } from "@/lib/api-client"

export type ObjectUrlState = { url: string; failed: boolean }

// Blob URL, since CSP blocks API images.
export function useObjectUrl(path: string | undefined): string {
  return useObjectUrlState(path).url
}

// Tells a failed download from loading.
export function useObjectUrlState(path: string | undefined): ObjectUrlState {
  const [loaded, setLoaded] = useState<{ path: string; url: string; failed: boolean } | null>(null)

  useEffect(() => {
    if (!path) return
    let active = true
    let url = ""
    fetchObjectUrl(path)
      .then((u) => {
        url = u
        if (active) setLoaded({ path, url: u, failed: false })
        else URL.revokeObjectURL(u)
      })
      .catch(() => {
        if (active) setLoaded({ path, url: "", failed: true })
      })
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [path])

  if (!path || loaded?.path !== path) return { url: "", failed: false }
  return { url: loaded.url, failed: loaded.failed }
}
