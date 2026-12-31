import type { Role } from "@/types/api"

// Role-gated top-level sections.
export type Section =
  | "dashboard"
  | "dashboard-financial"
  | "dashboard-operational"
  | "quotation"
  | "purchase-orders"
  | "invoices"
  | "cash-entries"
  | "receivables"
  | "payables"
  | "tax-recap"
  | "users"
  | "clients"
  | "vendors"
  | "products"
  | "purchases"
  | "purchase-notas"
  | "purchase-needs"
  | "stock"
  | "profit-report"

const COMMON: Section[] = ["dashboard", "clients", "vendors", "products"]

// Purchasing pages, finance never buys.
const PURCHASING: Section[] = ["purchases", "purchase-notas", "purchase-needs", "stock"]

// Bills and tax, finance head only.
const MONEY: Section[] = ["receivables", "payables", "tax-recap"]

// Mirrors the API mount gates.
const EXTRA: Record<Role, Section[]> = {
  superadmin: [
    "dashboard-financial",
    "dashboard-operational",
    "quotation",
    "purchase-orders",
    "invoices",
    "cash-entries",
    ...MONEY,
    "users",
    ...PURCHASING,
    "profit-report",
  ],
  operational: [
    "dashboard-operational",
    "quotation",
    "purchase-orders",
    ...PURCHASING,
    "profit-report",
  ],
  operational_input: ["dashboard-operational", "quotation", "purchase-orders", ...PURCHASING],
  finance: [
    "dashboard-financial",
    "invoices",
    "cash-entries",
    ...MONEY,
    "quotation",
    "purchase-orders",
    "purchase-notas",
    "stock",
    "profit-report",
  ],
  finance_input: ["invoices", "cash-entries", "receivables", "purchase-orders"],
}

// Unknown roles see common sections.
export function roleCanAccess(role: Role | undefined, section: Section): boolean {
  if (COMMON.includes(section)) return true
  if (!role) return false
  return EXTRA[role]?.includes(section) ?? false
}

// Unknown role fails closed.

const OPS_WRITE: readonly Role[] = ["superadmin", "operational", "operational_input"]

// Catalog, vendor, PO, purchase writes.
export function canWriteCatalog(role: Role | undefined): boolean {
  return role !== undefined && OPS_WRITE.includes(role)
}

const SELLING: readonly Role[] = ["superadmin", "operational", "finance", "finance_input"]
const COST: readonly Role[] = ["superadmin", "operational", "operational_input", "finance"]

// Harga jual and its figures.
export function seesSelling(role: Role | undefined): boolean {
  return role !== undefined && SELLING.includes(role)
}

// Harga beli.
export function seesCost(role: Role | undefined): boolean {
  return role !== undefined && COST.includes(role)
}

// Sets harga jual and discount.
export function setsPrices(role: Role | undefined): boolean {
  return role === "superadmin" || role === "operational"
}

// Creates and edits quotation drafts.
export function writesQuotation(role: Role | undefined): boolean {
  return canWriteCatalog(role)
}

// Downloads and exports quotations.
export function exportsQuotation(role: Role | undefined): boolean {
  return role === "superadmin" || role === "operational" || role === "finance"
}

// Financial dashboard figures.
export function canViewFinancial(role: Role | undefined): boolean {
  return role === "superadmin" || role === "finance"
}

// Finance input only reads clients.
const CLIENT_WRITE: readonly Role[] = ["superadmin", "operational", "operational_input", "finance"]
export function editsClients(role: Role | undefined): boolean {
  return role !== undefined && CLIENT_WRITE.includes(role)
}

// Operational input edits only purchase data.
export function managesPOs(role: Role | undefined): boolean {
  return role === "superadmin" || role === "operational"
}

// Batal after delivery is the owner's.
export function cancelsDelivered(role: Role | undefined): boolean {
  return role === "superadmin"
}

// The client PO file carries harga jual.
export function seesPoFile(role: Role | undefined): boolean {
  return seesSelling(role)
}

// Invoice writes beyond payment.
export function managesInvoices(role: Role | undefined): boolean {
  return role === "superadmin" || role === "finance"
}

// Lunas needs proof from finance input.
export function needsPaymentProof(role: Role | undefined): boolean {
  return role === "finance_input"
}

// Pathname to its section.
export function sectionFromPathname(pathname: string): Section {
  const [first = "", second = ""] = pathname.split("/").filter(Boolean)
  switch (first) {
    case "dashboard-financial":
      return "dashboard-financial"
    case "dashboard-operational":
      return "dashboard-operational"
    case "quotations":
      return "quotation"
    case "purchase-orders":
      return "purchase-orders"
    case "invoices":
      return "invoices"
    case "cash-entries":
      return "cash-entries"
    case "receivables":
      return "receivables"
    case "payables":
      return "payables"
    case "tax-recap":
      return "tax-recap"
    case "users":
      return "users"
    case "clients":
      return "clients"
    case "vendors":
      return "vendors"
    case "products":
      return "products"
    case "purchases":
      if (second === "add") return "purchase-needs"
      return second === "" || second === "po" ? "purchases" : "purchase-notas"
    case "purchase-needs":
      return "purchase-needs"
    case "stock":
      return "stock"
    case "profit-report":
      return "profit-report"
    default:
      return "dashboard"
  }
}

// Draft, PO and purchase editors.
const WRITE_PAGE =
  /^\/(quotations\/add|quotations\/[^/]+\/edit|purchase-orders\/[^/]+\/edit|purchases\/add|purchases\/[^/]+\/edit)\/?$/

// Read-only roles never open the editors.
export function roleCanOpen(role: Role | undefined, pathname: string): boolean {
  if (!roleCanAccess(role, sectionFromPathname(pathname))) return false
  return !WRITE_PAGE.test(pathname) || canWriteCatalog(role)
}
