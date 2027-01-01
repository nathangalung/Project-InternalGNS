import { execFileSync } from "node:child_process"
import type {
  PoCoverage,
  PurchaseOrderItemRow,
  PurchaseRow,
  StockMovement,
} from "../../src/types/generated"
import { apiURL } from "./env"
import { wibDay } from "./invoices"
import { adminToken, api, type SeedItem, type SeedVendor } from "./sales"
import { test as seedTest } from "./seed"

export { expect } from "./seed"

type BuyLine = { item: SeedItem; qty: number; price: number; poItemId?: number }

export const receiptFile = {
  name: "receipt.pdf",
  mimeType: "application/pdf",
  buffer: Buffer.from("%PDF-1.4\n%e2e receipt\n%%EOF\n"),
}

// Uploads the file, then receives.
export async function receivePurchase(id: number): Promise<PurchaseRow> {
  const { uploadUrl, objectKey } = await api<{ uploadUrl: string; objectKey: string }>(
    "GET",
    `/purchases/${id}/receipt/upload-url?fileName=receipt.pdf`,
  )
  const put = await fetch(`${apiURL}${uploadUrl}`, {
    method: "PUT",
    headers: { authorization: `Bearer ${adminToken()}`, "content-type": receiptFile.mimeType },
    body: receiptFile.buffer,
  })
  if (!put.ok) throw new Error(`upload receipt: ${put.status} ${await put.text()}`)
  await api("PATCH", `/purchases/${id}/receipt`, { objectKey })
  const { rowVersion } = await api<PurchaseRow>("GET", `/purchases/${id}`)
  return api<PurchaseRow>(
    "PATCH",
    `/purchases/${id}/status`,
    { to: "received" },
    { "If-Match": String(rowVersion) },
  )
}

let pcsId: number | undefined

async function pcs(): Promise<number> {
  if (pcsId === undefined) {
    const units = await api<{ id: number; code: string }[]>("GET", "/units")
    pcsId = units.find((u) => u.code === "PCS")?.id
    if (pcsId === undefined) throw new Error("unit PCS is not seeded")
  }
  return pcsId
}

// Purchases and takes, undone later.
export class PurchaseSeed {
  private readonly purchases: number[] = []
  private readonly pos = new Set<number>()

  // A nota, received unless told.
  async purchase(opts: {
    vendor: SeedVendor
    lines: BuyLine[]
    shippingCost?: number
    receive?: boolean
  }): Promise<PurchaseRow> {
    const unitId = await pcs()
    const created = await api<PurchaseRow>("POST", "/purchases", {
      vendorId: opts.vendor.id,
      purchaseDate: wibDay(),
      shippingCost: String(opts.shippingCost ?? 0),
      lines: opts.lines.map((l) => ({
        itemId: l.item.id,
        unitId,
        qty: String(l.qty),
        unitPrice: String(l.price),
        poItemId: l.poItemId,
      })),
    })
    this.purchases.push(created.id)
    for (const l of created.lines ?? []) if (l.poId) this.pos.add(l.poId)
    return opts.receive === false ? created : receivePurchase(created.id)
  }

  // Made on the page, undone too.
  adopt(id: number, poId: number): void {
    this.purchases.push(id)
    this.pos.add(poId)
  }

  // Takes clicked on the page.
  track(poId: number): void {
    this.pos.add(poId)
  }

  // Stok Awal, never undone.
  async opening(item: SeedItem, qty: number, unitCost: number): Promise<StockMovement> {
    return api<StockMovement>("POST", "/stock/opening", {
      itemId: item.id,
      unitId: await pcs(),
      qty: String(qty),
      unitCost: String(unitCost),
    })
  }

  async take(poId: number, poItemId: number, qty: number): Promise<void> {
    this.pos.add(poId)
    await api("POST", "/stock/takes", { poItemId, qty: String(qty) })
  }

  // Product lines of a PO.
  async poLines(poId: number): Promise<PurchaseOrderItemRow[]> {
    const items = await api<PurchaseOrderItemRow[]>("GET", `/purchase-orders/${poId}/items`)
    return items.filter((it) => it.itemType === "product")
  }

  // PO cancels only without costs.
  async cleanup(): Promise<void> {
    for (const poId of this.pos) {
      const cov = await api<PoCoverage>("GET", `/purchases/by-po/${poId}`).catch(() => null)
      for (const line of cov?.lines ?? []) {
        if (Number(line.takenQty) > 0) {
          await api("POST", "/stock/returns", { poItemId: line.poItemId, qty: line.takenQty })
        }
      }
    }
    for (const id of [...this.purchases].reverse()) {
      const p = await api<PurchaseRow>("GET", `/purchases/${id}`).catch(() => null)
      if (!p || p.status === "cancelled") continue
      await api(
        "PATCH",
        `/purchases/${id}/status`,
        { to: "cancelled", reason: "Pembersihan data e2e" },
        { "If-Match": String(p.rowVersion) },
      ).catch(() => undefined)
    }
  }
}

// Purchases are undone before seeds.
export const test = seedTest.extend<{ buy: PurchaseSeed }>({
  buy: async ({ seed }, use) => {
    void seed
    const buy = new PurchaseSeed()
    await use(buy)
    await buy.cleanup()
  },
})

// Ages a vendor price.
export function expireVendorPrice(vendorProductId: number): void {
  const dsn = process.env.DATABASE_URL
  if (!dsn) throw new Error("DATABASE_URL must name the database the API under test uses")
  execFileSync("psql", [dsn, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-v", `id=${vendorProductId}`], {
    input:
      "UPDATE vendor_products SET last_quoted_at = NOW() - INTERVAL '7 months' WHERE id = :id;\n",
  })
}

// Same text the web prints.
export function indonesianDate(iso: string): string {
  return new Date(`${iso}T12:00:00+07:00`).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  })
}
