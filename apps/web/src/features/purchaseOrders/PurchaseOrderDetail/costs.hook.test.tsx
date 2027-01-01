import { afterEach, describe, expect, it, vi } from "vitest"
import { mount, unmount } from "@/test/dom"
import type { PoLineCoverage, PoProfit } from "@/types/api"
import CostSection from "./CostSection"
import ProfitCard from "./ProfitCard"

const reads = vi.hoisted(() => ({ coverage: {}, profit: {} }))

vi.mock("@/features/purchases/hooks", () => ({ usePoCoverage: () => reads.coverage }))
vi.mock("@/features/profit/hooks", () => ({ usePoProfit: () => reads.profit }))
vi.mock("@/components/shared/EntityLink", () => ({
  default: ({ children }: { children: string }) => <span>{children}</span>,
}))
vi.mock("@/hooks/useNavTrail", () => ({ useTrailState: () => ({}) }))

afterEach(unmount)

const line = (over: Partial<PoLineCoverage>): PoLineCoverage => ({
  poItemId: 1,
  lineNumber: 1,
  itemName: "Tali Tambat",
  kind: "goods",
  unitCode: "PCS",
  qty: "3",
  billed: true,
  receivedQty: "0",
  takenQty: "0",
  orderedQty: "0",
  openQty: "3",
  actualCost: "0",
  stockQty: "0",
  sources: [],
  ...over,
})

const take = { kind: "stock", qty: "3", cost: "150000", date: "2026-12-24" }

describe("CostSection", () => {
  const open = async (...lines: PoLineCoverage[]) => {
    reads.coverage = { data: { lines } }
    await mount(<CostSection poId={7} writes={false} />)
    return document.body.textContent
  }

  it("lists recorded goods and counts the rest", async () => {
    const text = await open(
      line({ sources: [take], openQty: "0" }),
      line({ poItemId: 2, lineNumber: 2, itemName: "Cat Kapal", stockQty: "5" }),
      line({ poItemId: 3, lineNumber: 3, itemName: "Masker Debu" }),
    )
    expect(text).toContain("Diambil dari stok 3 PCS")
    expect(text).toContain("Stok tersedia 5 PCS")
    expect(text).not.toContain("Masker Debu")
    expect(text).toContain("Ada 1 produk lain yang belum dibeli atau diambil dari stok.")
  })

  it("shows no table before anything is bought", async () => {
    const text = await open(line({}), line({ poItemId: 2 }))
    expect(document.querySelector("table")).toBeNull()
    expect(text).toContain("Belum ada produk yang dibeli atau diambil dari stok.")
  })
})

describe("ProfitCard", () => {
  const plan: PoProfit = {
    poId: 7,
    salesValue: "300000",
    estimatedCost: "180000",
    cost: "180000",
    estimatedProfit: "120000",
    profit: "120000",
    marginPct: "40",
    isActual: false,
    linesTotal: 2,
    linesCovered: 0,
    serviceUncounted: false,
  }

  it.each<[string, Partial<PoProfit>, string[]]>([
    ["only the plan while nothing differs", {}, ["Rincian", "Estimasi"]],
    ["the latest cost beside it", { cost: "170000" }, ["Rincian", "Estimasi", "Terkini"]],
    ["the actual cost, equal or not", { isActual: true }, ["Rincian", "Estimasi", "Aktual"]],
  ])("shows %s", async (_name, over, headers) => {
    reads.profit = { data: { ...plan, ...over } }
    await mount(<ProfitCard poId={7} />)
    expect([...document.querySelectorAll("thead th")].map((th) => th.textContent)).toEqual(headers)
  })
})
