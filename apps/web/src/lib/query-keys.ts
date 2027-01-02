// Query key factory.
export const queryKeys = {
  auth: {
    me: () => ["me"] as const,
  },
  clients: {
    all: ["clients"] as const,
    // Matches every list variant, not detail.
    lists: () => ["clients", "list"] as const,
    list: (params: { limit?: number; offset?: number } = {}) =>
      ["clients", "list", params] as const,
    detail: (id: number) => ["clients", "detail", id] as const,
    search: (q: string) => ["clients", "search", q] as const,
    contacts: (companyId: number) => ["clients", companyId, "contacts"] as const,
    quotations: (id: number) => ["clients", id, "quotations"] as const,
  },
  countries: {
    all: ["countries"] as const,
    list: () => ["countries", "list"] as const,
  },
  items: {
    all: ["items"] as const,
    list: (params: Record<string, unknown> = {}) => ["items", "list", params] as const,
    detail: (id: number) => ["items", "detail", id] as const,
    search: (q: string) => ["items", "search", q] as const,
    catalogSearch: (q: string, minScore?: number, limit?: number, isActive?: boolean) =>
      ["items", "catalog-search", q, minScore ?? null, limit ?? null, isActive ?? null] as const,
    vendors: (id: number) => ["items", id, "vendors"] as const,
    priceHistory: (id: number, limit?: number) => ["items", id, "price-history", limit] as const,
    images: (id: number) => ["items", id, "images"] as const,
    quotations: (id: number) => ["items", id, "quotations"] as const,
  },
  vendors: {
    all: ["vendors"] as const,
    list: (params: { limit?: number; offset?: number } = {}) =>
      ["vendors", "list", params] as const,
    detail: (id: number) => ["vendors", "detail", id] as const,
    search: (q: string) => ["vendors", "search", q] as const,
    items: (id: number) => ["vendors", id, "items"] as const,
    quotations: (id: number) => ["vendors", id, "quotations"] as const,
  },
  units: {
    all: ["units"] as const,
    list: () => ["units", "list"] as const,
  },
  quotations: {
    all: ["quotations"] as const,
    list: (params: Record<string, unknown> = {}) => ["quotations", "list", params] as const,
    detail: (id: number) => ["quotations", "detail", id] as const,
    stats: () => ["quotations", "stats"] as const,
    requests: (id: number) => ["quotations", id, "requests"] as const,
    revisions: (id: number) => ["quotations", id, "revisions"] as const,
  },
  users: {
    all: ["users"] as const,
    list: (params: Record<string, unknown> = {}) => ["users", "list", params] as const,
    detail: (id: number) => ["users", "detail", id] as const,
  },
  purchaseOrders: {
    all: ["purchase-orders"] as const,
    list: (params: Record<string, unknown> = {}) => ["purchase-orders", "list", params] as const,
    detail: (id: number) => ["purchase-orders", "detail", id] as const,
    items: (id: number) => ["purchase-orders", id, "items"] as const,
    readiness: (id: number) => ["purchase-orders", id, "readiness"] as const,
    byQuotation: (quotationId: number) => ["purchase-orders", "by-quotation", quotationId] as const,
  },
  invoices: {
    all: ["invoices"] as const,
    list: (params: Record<string, unknown> = {}) => ["invoices", "list", params] as const,
    detail: (id: number) => ["invoices", "detail", id] as const,
    items: (id: number) => ["invoices", id, "items"] as const,
    byQuotation: (quotationId: number) => ["invoices", "by-quotation", quotationId] as const,
    summary: () => ["invoices", "summary"] as const,
  },
  cashEntries: {
    all: ["cash-entries"] as const,
    list: (params: Record<string, unknown> = {}) => ["cash-entries", "list", params] as const,
    summary: (params: Record<string, unknown> = {}) => ["cash-entries", "summary", params] as const,
    categories: () => ["cash-entries", "categories"] as const,
    history: (id: number) => ["cash-entries", "history", id] as const,
    deleted: (params: Record<string, unknown> = {}) => ["cash-entries", "deleted", params] as const,
  },
  dashboard: {
    all: ["dashboard"] as const,
    summary: (from: string, to: string) => ["dashboard", "summary", from, to] as const,
    tasks: ["dashboard", "tasks"] as const,
    findings: ["dashboard", "findings"] as const,
    bills: ["dashboard", "bills"] as const,
    rankings: (subject: string, sort: string, from: string, to: string) =>
      ["dashboard", "rankings", subject, sort, from, to] as const,
    timeseries: (metric: string, from: string, to: string, interval: string) =>
      ["dashboard", "timeseries", metric, from, to, interval] as const,
  },
} as const
