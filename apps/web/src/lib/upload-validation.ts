// Per-asset upload policy.
export type AssetKind =
  | "clientLogo"
  | "vendorLogo"
  | "itemImage"
  | "invoiceAttachment"
  | "paymentProof"
  | "poDoc"
  | "purchaseReceipt"

type Policy = {
  maxBytes: number
  mimeTypes: ReadonlySet<string>
  extensions: ReadonlySet<string>
  label: string
}

const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"])
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"])
const DOC_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
])
const DOC_EXTS = new Set([".pdf", ".png", ".jpg", ".jpeg", ".webp", ".xlsx", ".xls"])

const MB = 1024 * 1024

// Asset policy table.
const POLICIES: Record<AssetKind, Policy> = {
  clientLogo: {
    maxBytes: 2 * MB,
    mimeTypes: IMAGE_MIMES,
    extensions: IMAGE_EXTS,
    label: "logo klien",
  },
  vendorLogo: {
    maxBytes: 2 * MB,
    mimeTypes: IMAGE_MIMES,
    extensions: IMAGE_EXTS,
    label: "logo vendor",
  },
  itemImage: {
    maxBytes: 5 * MB,
    mimeTypes: IMAGE_MIMES,
    extensions: IMAGE_EXTS,
    label: "foto produk",
  },
  invoiceAttachment: {
    maxBytes: 20 * MB,
    mimeTypes: DOC_MIMES,
    extensions: DOC_EXTS,
    label: "lampiran invoice",
  },
  // Same bucket rules as attachments
  paymentProof: {
    maxBytes: 20 * MB,
    mimeTypes: DOC_MIMES,
    extensions: DOC_EXTS,
    label: "bukti pembayaran",
  },
  poDoc: { maxBytes: 20 * MB, mimeTypes: DOC_MIMES, extensions: DOC_EXTS, label: "dokumen PO" },
  purchaseReceipt: {
    maxBytes: 20 * MB,
    mimeTypes: new Set(["application/pdf", "image/jpeg", "image/png"]),
    extensions: new Set([".pdf", ".jpg", ".jpeg", ".png"]),
    label: "berkas nota",
  },
}

function extOf(name: string): string {
  const i = name.lastIndexOf(".")
  return i < 0 ? "" : name.slice(i).toLowerCase()
}

function fmtMB(bytes: number): string {
  return `${Math.round((bytes / MB) * 10) / 10} MB`
}

// Throws Error on violation.
export function validateAsset(kind: AssetKind, file: File): void {
  const policy = POLICIES[kind]
  if (file.size <= 0) {
    throw new Error(`Berkas ${policy.label} kosong.`)
  }
  if (file.size > policy.maxBytes) {
    throw new Error(`Ukuran ${policy.label} melebihi ${fmtMB(policy.maxBytes)}.`)
  }
  const ext = extOf(file.name)
  if (!policy.extensions.has(ext)) {
    const allowed = Array.from(policy.extensions).join(", ")
    throw new Error(`Format ${policy.label} tidak didukung. Gunakan: ${allowed}.`)
  }
  // Empty MIME passes, extension decides.
  if (file.type && !policy.mimeTypes.has(file.type)) {
    throw new Error(`Jenis berkas ${policy.label} tidak didukung.`)
  }
}
