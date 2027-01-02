import type { Role } from "@/types/api"

// Role-gated top-level sections.
export type Section =
  | "dashboard"
  | "dashboard-operations"
  | "dashboard-finance"
  | "dashboard-rankings"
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
  | "purchase-receipts"
  | "purchase-needs"
  | "stock"
  | "profit-report"

const ALL_ROLE_SECTIONS: Section[] = ["dashboard", "clients", "vendors", "products"]

// Purchasing pages, finance never buys.
const PURCHASING_SECTIONS: Section[] = ["purchases", "purchase-receipts", "purchase-needs", "stock"]

// Bills and tax, finance head only.
const BILL_AND_TAX_SECTIONS: Section[] = ["receivables", "payables", "tax-recap"]

// Mirrors the API mount gates.
const ROLE_SECTIONS: Record<Role, Section[]> = {
  superadmin: [
    "dashboard-operations",
    "dashboard-finance",
    "dashboard-rankings",
    "quotation",
    "purchase-orders",
    "invoices",
    "cash-entries",
    ...BILL_AND_TAX_SECTIONS,
    "users",
    ...PURCHASING_SECTIONS,
    "profit-report",
  ],
  operational: [
    "dashboard-operations",
    "dashboard-rankings",
    "quotation",
    "purchase-orders",
    ...PURCHASING_SECTIONS,
    "profit-report",
  ],
  operational_input: [
    "dashboard-operations",
    "dashboard-rankings",
    "quotation",
    "purchase-orders",
    ...PURCHASING_SECTIONS,
  ],
  finance: [
    "dashboard-finance",
    "dashboard-rankings",
    "invoices",
    "cash-entries",
    ...BILL_AND_TAX_SECTIONS,
    "quotation",
    "purchase-orders",
    "purchase-receipts",
    "stock",
    "profit-report",
  ],
  finance_input: [
    "dashboard-finance",
    "invoices",
    "cash-entries",
    "receivables",
    "purchase-orders",
  ],
}

// Unknown roles see common sections.
export function roleCanAccess(role: Role | undefined, section: Section): boolean {
  if (ALL_ROLE_SECTIONS.includes(section)) return true
  if (!role) return false
  return ROLE_SECTIONS[role]?.includes(section) ?? false
}

// Unknown role fails closed.

const CATALOG_WRITERS: readonly Role[] = ["superadmin", "operational", "operational_input"]

// Catalog, vendor, PO, purchase writes.
export function canWriteCatalog(role: Role | undefined): boolean {
  return role !== undefined && CATALOG_WRITERS.includes(role)
}

const SELLING_PRICE_VIEWERS: readonly Role[] = [
  "superadmin",
  "operational",
  "finance",
  "finance_input",
]
const COST_VIEWERS: readonly Role[] = ["superadmin", "operational", "operational_input", "finance"]

// Harga jual and its figures.
export function seesSelling(role: Role | undefined): boolean {
  return role !== undefined && SELLING_PRICE_VIEWERS.includes(role)
}

// Harga beli.
export function seesCost(role: Role | undefined): boolean {
  return role !== undefined && COST_VIEWERS.includes(role)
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

// Quotation and PO dashboard figures.
export function canViewSales(role: Role | undefined): boolean {
  return canWriteCatalog(role)
}

// Finance input only reads clients.
const CLIENT_EDITORS: readonly Role[] = [
  "superadmin",
  "operational",
  "operational_input",
  "finance",
]
export function editsClients(role: Role | undefined): boolean {
  return role !== undefined && CLIENT_EDITORS.includes(role)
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
    case "dashboard":
      if (second === "finance") return "dashboard-finance"
      return second === "rankings" ? "dashboard-rankings" : "dashboard-operations"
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
      return second === "" || second === "po" ? "purchases" : "purchase-receipts"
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
