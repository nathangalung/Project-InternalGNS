// Mirrors validate, contact_rules.json tests both.

export const PHONE_ERROR = "Nomor telepon harus 9 sampai 15 digit angka."

export const EMAIL_ERROR = "Format email tidak valid."

export const ADDRESS_ERROR = "Alamat harus minimal 10 karakter dan mengandung huruf."

// Matches company_contacts_phone_check.
const PHONE_MIN_DIGITS = 9
const PHONE_MAX_DIGITS = 15

// The Go rule, verbatim.
const EMAIL_PATTERN =
  /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/

// ASCII digits of s.
export function digitsOnly(s: string): string {
  return s.replace(/[^0-9]/g, "")
}

// Digits with a leading +.
export function phoneInput(s: string): string {
  return (s.trim().startsWith("+") ? "+" : "") + digitsOnly(s)
}

// Counts digits, ignores separators.
export function isValidPhone(s: string): boolean {
  const n = digitsOnly(s).length
  return n >= PHONE_MIN_DIGITS && n <= PHONE_MAX_DIGITS
}

// Checked as given, trim first.
export function isValidEmail(s: string): boolean {
  return EMAIL_PATTERN.test(s)
}

export function isValidAddress(s: string): boolean {
  const t = s.trim()
  return t.length >= 10 && /[a-zA-Z]/.test(t)
}

// Optional phone, checked once filled.
export function optionalPhoneError(s: string): string | null {
  const t = s.trim()
  return t === "" || isValidPhone(t) ? null : PHONE_ERROR
}

// Optional email, checked once filled.
export function optionalEmailError(s: string): string | null {
  const t = s.trim()
  return t === "" || isValidEmail(t) ? null : EMAIL_ERROR
}

// Optional until the PO gate.
export function optionalAddressError(s: string): string | null {
  return s.trim() === "" || isValidAddress(s) ? null : ADDRESS_ERROR
}

export const NPWP_ERROR = "NPWP harus 16 digit angka."

// Mirrors validate.ClientNPWP, blank country is Indonesia.
export function optionalNpwpError(s: string, countryCode: string): string | null {
  const t = s.trim()
  const indonesian = countryCode === "" || countryCode.toUpperCase() === "IDN"
  if (t === "" || !indonesian) return null
  return /^[0-9. -]+$/.test(t) && digitsOnly(t).length === 16 ? null : NPWP_ERROR
}

export const TKU_ERROR = "Nomor TKU harus 22 digit angka dan diawali NPWP klien."

// Mirrors validate.ClientTKU.
export function optionalTkuError(s: string, npwp: string, countryCode: string): string | null {
  const t = s.trim()
  const indonesian = countryCode === "" || countryCode.toUpperCase() === "IDN"
  if (t === "" || !indonesian) return null
  const digits = digitsOnly(t)
  const ok = /^[0-9. -]+$/.test(t) && digits.length === 22 && digits.startsWith(digitsOnly(npwp))
  return ok ? null : TKU_ERROR
}

// Mirrors clients.MsgContactReach.
export const CONTACT_REACH_ERROR = "Isi email atau nomor telepon."

// At least an email or phone.
export function contactReachError(email: string, phone: string): string | null {
  return email.trim() === "" && phone.trim() === "" ? CONTACT_REACH_ERROR : null
}
