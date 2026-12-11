// Mirrors validate/url.go, so anchors never run script.

export const PRODUCT_URL_ERROR = "Link produk harus diawali http:// atau https://."

export const STORE_URL_ERROR = "Link toko harus diawali http:// atau https://."

// Mirrors vendors.MsgVendorReach.
export const VENDOR_REACH_ERROR = "Isi nomor telepon, email, Link Toko atau alamat."

const MAX_URL_LEN = 2048

// Parsed link, or null.
function parse(s: string): URL | null {
  if (s.length > MAX_URL_LEN || /\s/.test(s)) return null
  try {
    const u = new URL(s)
    if (u.protocol !== "http:" && u.protocol !== "https:") return null
    return u.hostname ? u : null
  } catch {
    return null
  }
}

// Optional link, checked once filled.
function linkError(s: string, message: string): string | null {
  const t = s.trim()
  return t === "" || parse(t) ? null : message
}

// Product link error, or null.
export function productUrlError(s: string): string | null {
  return linkError(s, PRODUCT_URL_ERROR)
}

// Store link error, or null.
export function storeUrlError(s: string): string | null {
  return linkError(s, STORE_URL_ERROR)
}

export type VendorReach = { phone: string; email: string; storeUrl: string; location: string }

// Active vendor needs one way.
export function vendorReachError(r: VendorReach, active: boolean): string | null {
  const blank = [r.phone, r.email, r.storeUrl, r.location].every((s) => s.trim() === "")
  return active && blank ? VENDOR_REACH_ERROR : null
}

export type StoreLink = { href: string; host: string }

// Safe anchor target, or null.
export function storeLink(url: string | null | undefined): StoreLink | null {
  const t = url?.trim() ?? ""
  const u = t ? parse(t) : null
  return u ? { href: t, host: u.hostname.replace(/^www\./, "") } : null
}
