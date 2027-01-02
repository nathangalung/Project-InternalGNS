import { describe, expect, it } from "vitest"
import type { Role } from "@/types/api"
import {
  cancelsDelivered,
  canViewFinancial,
  canWriteCatalog,
  editsClients,
  exportsQuotation,
  managesInvoices,
  managesPOs,
  needsPaymentProof,
  roleCanAccess,
  roleCanOpen,
  type Section,
  sectionFromPathname,
  seesCost,
  seesPoFile,
  seesSelling,
  setsPrices,
  writesQuotation,
} from "./rbac"

const ALL: Section[] = [
  "dashboard",
  "dashboard-operations",
  "dashboard-finance",
  "dashboard-rankings",
  "quotation",
  "purchase-orders",
  "invoices",
  "cash-entries",
  "receivables",
  "payables",
  "tax-recap",
  "users",
  "clients",
  "vendors",
  "products",
  "purchases",
  "purchase-receipts",
  "purchase-needs",
  "stock",
  "profit-report",
]

const ROLES: Role[] = ["superadmin", "operational", "operational_input", "finance", "finance_input"]

const PURCHASING_SECTIONS: Section[] = ["purchases", "purchase-receipts", "purchase-needs", "stock"]

const BILL_AND_TAX_SECTIONS: Section[] = ["receivables", "payables", "tax-recap"]

// Sections beyond the common 4, per role.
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
    "quotation",
    "purchase-orders",
    "invoices",
    "cash-entries",
    ...BILL_AND_TAX_SECTIONS,
    "purchase-receipts",
    "stock",
    "profit-report",
  ],
  finance_input: [
    "dashboard-finance",
    "purchase-orders",
    "invoices",
    "cash-entries",
    "receivables",
  ],
}

describe("roleCanAccess", () => {
  for (const role of ROLES) {
    it(`${role} reaches its sections and no other`, () => {
      for (const s of ALL) {
        const common = ["dashboard", "clients", "vendors", "products"].includes(s)
        expect(roleCanAccess(role, s), s).toBe(common || ROLE_SECTIONS[role].includes(s))
      }
    })
  }

  it("unknown role sees only the sections every role has", () => {
    expect(roleCanAccess(undefined, "clients")).toBe(true)
    expect(roleCanAccess(undefined, "invoices")).toBe(false)
  })
})

describe("capabilities", () => {
  // Columns follow the expect order below.
  const table: [Role | undefined, boolean[]][] = [
    ["superadmin", [true, true, true, true, true, true, true, true, true, true]],
    ["operational", [true, true, true, true, true, false, true, false, true, true]],
    ["operational_input", [false, true, false, true, false, false, true, false, false, false]],
    ["finance", [true, true, false, false, true, true, true, true, false, true]],
    ["finance_input", [true, false, false, false, false, false, false, false, false, true]],
    [undefined, [false, false, false, false, false, false, false, false, false, false]],
    ["admin" as Role, [false, false, false, false, false, false, false, false, false, false]],
  ]
  it.each(table)("%s", (role, want) => {
    expect([
      seesSelling(role),
      seesCost(role),
      setsPrices(role),
      writesQuotation(role),
      exportsQuotation(role),
      canViewFinancial(role),
      editsClients(role),
      managesInvoices(role),
      managesPOs(role),
      seesPoFile(role),
    ]).toEqual(want)
    expect(canWriteCatalog(role)).toBe(writesQuotation(role))
    expect(cancelsDelivered(role)).toBe(role === "superadmin")
    expect(needsPaymentProof(role)).toBe(role === "finance_input")
  })
})

describe("roleCanOpen", () => {
  it.each<[Role | undefined, string, boolean]>([
    ["finance", "/quotations/12", true],
    ["finance", "/quotations/add", false],
    ["finance", "/quotations/12/edit", false],
    ["finance", "/purchase-orders/3/edit", false],
    ["finance_input", "/purchase-orders/3", true],
    ["finance_input", "/purchase-orders/3/edit/", false],
    ["finance_input", "/quotations/12", false],
    ["operational_input", "/quotations/add", true],
    ["operational_input", "/purchase-orders/3/edit", true],
    ["operational_input", "/invoices", false],
    ["superadmin", "/users", true],
    ["finance", "/purchases/7", true],
    ["finance", "/purchases/add", false],
    ["finance", "/purchases/7/edit", false],
    ["finance", "/profit-report", true],
    ["operational_input", "/purchases/add", true],
    ["operational_input", "/purchases/7/edit", true],
    ["operational_input", "/stock/4/19", true],
    ["operational_input", "/profit-report", false],
    ["finance", "/purchase-needs", false],
    ["finance", "/purchases/po/7", false],
    ["finance", "/purchases", false],
    ["finance", "/purchases/receipts", true],
    ["operational", "/purchases/po/7", true],
    ["finance_input", "/purchase-needs", false],
    ["finance_input", "/stock", false],
  ])("%s %s", (role, path, want) => {
    expect(roleCanOpen(role, path)).toBe(want)
  })
})

describe("sectionFromPathname every section", () => {
  it.each<[string, Section]>([
    ["/quotations/new", "quotation"],
    ["/quotations/12/edit", "quotation"],
    ["/purchase-orders/9/edit", "purchase-orders"],
    ["/invoices/4", "invoices"],
    ["/cash-entries", "cash-entries"],
    ["/receivables", "receivables"],
    ["/payables", "payables"],
    ["/tax-recap", "tax-recap"],
    ["/users", "users"],
    ["/clients/2", "clients"],
    ["/vendors/3", "vendors"],
    ["/products/5", "products"],
    ["/purchases", "purchases"],
    ["/purchases/po/7", "purchases"],
    ["/purchases/receipts", "purchase-receipts"],
    ["/purchases/7", "purchase-receipts"],
    ["/purchases/7/edit", "purchase-receipts"],
    ["/purchases/add", "purchase-needs"],
    ["/purchase-needs", "purchase-needs"],
    ["/stock/4/19", "stock"],
    ["/profit-report", "profit-report"],
    ["", "dashboard"],
    ["/", "dashboard"],
    ["/dashboard/operations", "dashboard-operations"],
    ["/dashboard/finance", "dashboard-finance"],
    ["/dashboard/rankings", "dashboard-rankings"],
    ["/login", "dashboard"],
  ])("%s", (path, want) => {
    expect(sectionFromPathname(path)).toBe(want)
  })
})
