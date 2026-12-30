import type { Role } from "@/types/api"

type Access = { role: Role; isActive: boolean }

// Mirrors users.Repo.Update session revocation.
export function endsSessions(before: Access, after: Access & { password?: string }): boolean {
  return (
    before.role !== after.role ||
    (before.isActive && !after.isActive) ||
    (after.password ?? "").length > 0
  )
}

// Role names in the UI.
export const ROLE_LABEL: Record<Role, string> = {
  superadmin: "Super Admin",
  operational: "Kepala Operasional",
  operational_input: "Input Data Operasional",
  finance: "Kepala Keuangan",
  finance_input: "Input Data Keuangan",
}

// What each role may do.
export const ROLE_HINT: Record<Role, string> = {
  superadmin: "Semua akses, termasuk kelola pengguna.",
  operational:
    "Quotation, PO, katalog, harga beli dan harga jual. Status quotation diubah Super Admin.",
  operational_input:
    "Data klien, permintaan klien, harga beli dan katalog. Di PO hanya harga beli dan vendor. Tidak melihat harga jual atau profit.",
  finance:
    "Invoice, Kas & Bank, Piutang & Hutang, Rekap Pajak, dashboard keuangan, NPWP dan TKU klien. Data operasional hanya dibaca.",
  finance_input:
    "Invoice, pembayaran klien, piutang, ekspor Coretax dan Kas & Bank. Tidak melihat harga beli atau profit.",
}

// Order the role pickers list them.
export const ROLE_ORDER: readonly Role[] = [
  "superadmin",
  "operational",
  "operational_input",
  "finance",
  "finance_input",
]
