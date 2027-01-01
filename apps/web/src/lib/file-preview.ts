// How a file previews.
export type PreviewKind = "pdf" | "image" | "none"

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "webp"])

// Preview kind by file extension.
export function previewKind(fileName: string | undefined): PreviewKind {
  const name = (fileName ?? "").toLowerCase()
  const dot = name.lastIndexOf(".")
  const ext = dot < 0 ? "" : name.slice(dot + 1)
  if (ext === "pdf") return "pdf"
  return IMAGE_EXT.has(ext) ? "image" : "none"
}

// Strips the folder and timestamp prefix.
export function fileNameFromKey(objectKey: string | undefined): string {
  if (!objectKey) return ""
  const last = objectKey.split("/").pop() ?? ""
  const dash = last.indexOf("-")
  return dash >= 0 ? last.slice(dash + 1) : last
}

// The address carries the key.
export function fileNameFromUrl(downloadUrl: string | undefined): string {
  const query = downloadUrl?.split("?")[1]
  return fileNameFromKey(new URLSearchParams(query).get("key") ?? undefined)
}
