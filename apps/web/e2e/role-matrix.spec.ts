import { expect, type Session, test } from "./fixtures"

// Expectations written out, not derived from rbac.ts.

const MISSING = "999999999"

type Grant = "superadmin" | "operational" | "operational_input" | "finance" | "finance_input"

type RouteCase = { path: string; heading: string | RegExp; allowed: readonly Grant[] }

const everyone: readonly Grant[] = [
  "superadmin",
  "operational",
  "operational_input",
  "finance",
  "finance_input",
]
// Operational writers, who also open the editors
const sales: readonly Grant[] = ["superadmin", "operational", "operational_input"]
// The finance head reads quotations
const quotes: readonly Grant[] = [...sales, "finance"]
const money: readonly Grant[] = ["superadmin", "finance", "finance_input"]
const moneyBoard: readonly Grant[] = ["superadmin", "finance"]
// Purchasing readers, writers are sales
const buyers: readonly Grant[] = [...sales, "finance"]
const profitReaders: readonly Grant[] = ["superadmin", "operational", "finance"]
const adminOnly: readonly Grant[] = ["superadmin"]

const routes: readonly RouteCase[] = [
  {
    path: "/dashboard/operations",
    heading: "Dashboard Operasional",
    allowed: ["superadmin", "operational", "operational_input"],
  },
  {
    path: "/dashboard/finance",
    heading: "Dashboard Keuangan",
    allowed: ["superadmin", "finance", "finance_input"],
  },
  {
    path: "/dashboard/rankings",
    heading: "Peringkat Teratas",
    allowed: ["superadmin", "operational", "operational_input", "finance"],
  },
  { path: "/quotations", heading: "Daftar Quotation", allowed: quotes },
  { path: "/quotations/add", heading: "Tambah Quotation Baru", allowed: sales },
  { path: `/quotations/${MISSING}`, heading: "Quotation Tidak Ditemukan", allowed: quotes },
  { path: `/quotations/${MISSING}/edit`, heading: "Quotation Tidak Ditemukan", allowed: sales },
  { path: "/purchase-orders", heading: "Daftar Purchase Order", allowed: everyone },
  {
    path: `/purchase-orders/${MISSING}`,
    heading: "Purchase Order Tidak Ditemukan",
    allowed: everyone,
  },
  {
    path: `/purchase-orders/${MISSING}/edit`,
    heading: "Purchase Order Tidak Ditemukan",
    allowed: sales,
  },
  { path: "/invoices", heading: "Catatan Penjualan", allowed: money },
  { path: `/invoices/${MISSING}`, heading: "Invoice Tidak Ditemukan", allowed: money },
  { path: "/cash-entries", heading: "Kas & Bank", allowed: money },
  { path: "/receivables", heading: /^Piutang/, allowed: money },
  { path: "/payables", heading: "Piutang & Hutang", allowed: moneyBoard },
  { path: "/tax-recap", heading: "Rekap Pajak", allowed: moneyBoard },
  { path: "/purchases", heading: "Monitoring Pembelian", allowed: sales },
  { path: "/purchases/receipts", heading: "Catatan Pembelian", allowed: buyers },
  {
    path: `/purchases/po/${MISSING}`,
    heading: "Pembelian PO Tidak Ditemukan",
    allowed: sales,
  },
  { path: "/purchases/add", heading: "Nota Pembelian Baru", allowed: sales },
  { path: `/purchases/${MISSING}`, heading: "Pembelian Tidak Ditemukan", allowed: buyers },
  { path: `/purchases/${MISSING}/edit`, heading: "Pembelian Tidak Ditemukan", allowed: sales },
  { path: "/purchase-needs", heading: "Tambah Pembelian", allowed: sales },
  { path: "/stock", heading: "Stok Barang", allowed: buyers },
  { path: `/stock/${MISSING}/${MISSING}`, heading: "Stok Tidak Ditemukan", allowed: buyers },
  { path: "/profit-report", heading: "Laporan Laba", allowed: profitReaders },
  { path: "/clients", heading: "Daftar Klien", allowed: everyone },
  { path: `/clients/${MISSING}`, heading: "Klien Tidak Ditemukan", allowed: everyone },
  { path: "/vendors", heading: "Daftar Vendor", allowed: everyone },
  { path: `/vendors/${MISSING}`, heading: "Vendor Tidak Ditemukan", allowed: everyone },
  { path: "/products", heading: "Produk & Jasa", allowed: everyone },
  { path: `/products/${MISSING}`, heading: "Produk Tidak Ditemukan", allowed: everyone },
  { path: "/users", heading: "Manajemen Pengguna", allowed: adminOnly },
  { path: `/users/${MISSING}`, heading: "Pengguna Tidak Ditemukan", allowed: adminOnly },
]

const sessions: readonly Session[] = [
  "superadmin",
  "operational",
  "operational_input",
  "finance",
  "finance_input",
  "anonymous",
]

// Pathname only, exact.
function atPath(path: string): RegExp {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return new RegExp(`^[^/]+//[^/]+${escaped}(\\?.*)?$`)
}

// Each role's own dashboard.
const home = (session: Session) =>
  session.startsWith("finance") ? "/dashboard/finance" : "/dashboard/operations"

for (const session of sessions) {
  test.describe(`${session} route matrix`, () => {
    test.use({ session })

    for (const route of routes) {
      const allowed = session !== "anonymous" && route.allowed.includes(session)
      const verdict =
        session === "anonymous" ? "goes to login" : allowed ? "opens" : "returns to the dashboard"

      test(`${route.path} ${verdict}`, async ({ page }) => {
        await page.goto(route.path)
        if (session === "anonymous") {
          await expect(page).toHaveURL(atPath("/login"))
          await expect(page.getByRole("heading", { name: "Masuk" })).toBeVisible()
          return
        }
        if (allowed) {
          await expect(
            page.getByRole("heading", { name: route.heading, exact: true }),
          ).toBeVisible()
          await expect(page).toHaveURL(atPath(route.path))
          return
        }
        await expect(page).toHaveURL(atPath(home(session)))
        await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible()
      })
    }

    if (session !== "anonymous") {
      test("/login returns a signed-in reader to the dashboard", async ({ page }) => {
        await page.goto("/login")
        await expect(page).toHaveURL(atPath(home(session)))
        await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible()
      })

      test("an unknown address shows the not-found page", async ({ page }) => {
        await page.goto("/tidak-ada-halaman-ini")
        await expect(page.getByRole("heading", { name: /tidak ditemukan/i })).toBeVisible()
      })
    }
  })
}

// A cut or mistyped address.
test("a malformed id reads as not found, never as a fault", async ({ page }) => {
  for (const [path, heading] of [
    ["/quotations/abc", "Quotation Tidak Ditemukan"],
    ["/quotations/abc/edit", "Quotation Tidak Ditemukan"],
    ["/purchase-orders/0", "Purchase Order Tidak Ditemukan"],
    ["/purchase-orders/abc/edit", "Purchase Order Tidak Ditemukan"],
    ["/invoices/abc", "Invoice Tidak Ditemukan"],
    ["/purchases/abc", "Pembelian Tidak Ditemukan"],
    ["/purchases/abc/edit", "Pembelian Tidak Ditemukan"],
    ["/purchases/po/abc", "Pembelian PO Tidak Ditemukan"],
    ["/stock/abc/1", "Stok Tidak Ditemukan"],
    ["/clients/1.5", "Klien Tidak Ditemukan"],
    ["/vendors/-1", "Vendor Tidak Ditemukan"],
    ["/products/abc", "Produk Tidak Ditemukan"],
    ["/users/abc", "Pengguna Tidak Ditemukan"],
  ]) {
    await page.goto(path)
    await expect(page.getByRole("heading", { name: heading }), path).toBeVisible()
  }
})
