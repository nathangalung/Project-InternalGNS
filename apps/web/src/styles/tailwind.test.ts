import { describe, expect, it } from "vitest"

const css = Object.values(
  import.meta.glob<string>("./tailwind.css", { query: "?raw", import: "default", eager: true }),
)[0]

const sources = import.meta.glob<string>("/src/{components,features}/**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
})

const token = (name: string) => css.match(new RegExp(`--color-${name}: (#[0-9a-f]{6})`))?.[1] ?? ""

// WCAG relative luminance.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe("base styles", () => {
  it("gives form controls the page font", () => {
    expect(css).toMatch(/input,\s+select,\s+textarea \{\s+font-family: inherit;/)
  })

  it.each([
    ["error", "surface"],
    ["error", "dark-100"],
    ["dark-600", "surface"],
    ["dark-600", "dark-100"],
  ])("reads %s text on %s at 4.5 to 1", (text, ground) => {
    expect(contrast(token(text), token(ground))).toBeGreaterThanOrEqual(4.5)
  })

  // Too pale on white.
  it.each([
    "features/quotations/QuotationDetail/CostBreakdown.tsx",
    "features/quotations/Step4Summary.tsx",
    "features/clients/ClientAdd/index.tsx",
    "features/clients/ClientAdd/clientAddForm.ts",
    "features/clients/ClientAdd/CompanyCard.tsx",
    "features/items/AddVendorToItemModal.tsx",
    "features/users/PasswordChecklist.tsx",
    "features/invoices/InvoiceDetail/FileCard.tsx",
    "features/purchaseOrders/PurchaseOrderDetail/FileCard.tsx",
  ])("%s has no pale text", (file) => {
    expect(sources[`/src/${file}`]).not.toMatch(/text-(\[#(10B981|EF4444|94A3B8)\]|dark-400)/)
  })

  it("keeps the empty search text readable", () => {
    expect(sources["/src/components/shared/SearchCombobox.tsx"]).toMatch(
      /messageCls = ".*text-dark-600"/,
    )
  })

  // Badges and avatars stay 12px.
  it("keeps reading text at 13px and semibold at most", () => {
    const badges = /(StatusBadge|EntityLogo|AuthorMarks)\.tsx$/
    const found = Object.entries(sources).filter(
      ([file, text]) =>
        /font-(extra)?bold/.test(text) ||
        (!badges.test(file) &&
          /text-(xs|caption|overline)\b|text-\[(\d|1[0-2])(\.\d+)?px\]/.test(text)),
    )
    expect(found.map(([file]) => file)).toEqual([])
  })
})
