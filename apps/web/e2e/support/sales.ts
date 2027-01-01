import { execFileSync } from "node:child_process"
import { randomBytes, randomInt } from "node:crypto"
import { readFileSync } from "node:fs"
import type {
  InvoiceDetail,
  PurchaseOrderItemRow,
  PurchaseOrderRow,
  QuotationDetail,
} from "../../src/types/generated"
import type { Tokens } from "./api"
import { apiURL, authFile } from "./env"

// Run prefix keeps workers apart.

export type ApiError = Error & { status: number; body: unknown }

export type SeedClient = {
  id: number
  name: string
  number: string
  contactId?: number
  contactEmail?: string
}
export type SeedVendor = { id: number; name: string }
// Seeded vendors carry Link Toko.
export const SEED_STORE_URL = "https://toko.example/vendor"
// Link's harga beli, when linked.
export type SeedItem = {
  id: number
  name: string
  impaCode: string
  vendorProductId?: number
  cost?: number
}
// Catalog item or free text.
export type SeedLine = ({ item: SeedItem; requested?: string } | { freeText: string }) & {
  qty: number
  price: number
  cost?: number
  // Unpriced and left out of the PO.
  noOffer?: boolean
  // Starts Belum dicek, like an import.
  unchecked?: boolean
  // Defaults to the shipping address.
  dest?: string
}
export type SeedQuotation = Pick<QuotationDetail, "id" | "quotationNo" | "version" | "status">

export type { QuotationDetail }

export type PurchaseOrder = PurchaseOrderRow

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE"

// Superadmin token saved by auth.setup.ts.
export function adminToken(): string {
  return (JSON.parse(readFileSync(authFile("superadmin"), "utf8")) as Tokens).token
}

// Unique run-safe name prefix.
function uniquePrefix(): string {
  return `E2E${randomBytes(4).toString("hex").toUpperCase()}`
}

// Codes 9xxxxx never meet real IMPA codes.
export async function uniqueImpa(): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const code = String(900000 + randomInt(100000))
    const rows = await api<{ impaCode?: string }[]>(
      "GET",
      `/items?q=${code}&isActive=true&limit=10`,
    )
    if (!rows.some((r) => r.impaCode === code)) return code
  }
  throw new Error("no free IMPA code in the test block")
}

// Quotation import adds nothing.
export async function expectNotInCatalog(name: string): Promise<void> {
  const rows = await api<{ name: string }[]>("GET", `/items?q=${encodeURIComponent(name)}`)
  if (rows.some((r) => r.name === name)) throw new Error(`item ${name} was created`)
}

export async function api<T>(
  method: Method,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const res = await fetch(`${apiURL}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${adminToken()}`,
      "content-type": "application/json",
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  const parsed: unknown = text ? JSON.parse(text) : undefined
  if (!res.ok) {
    const err = new Error(`${method} ${path}: ${res.status} ${text}`) as ApiError
    err.status = res.status
    err.body = parsed
    throw err
  }
  return parsed as T
}

let unitIds: Map<string, number> | undefined

async function unitId(code: string): Promise<number> {
  if (!unitIds) {
    const units = await api<{ id: number; code: string }[]>("GET", "/units")
    unitIds = new Map(units.map((u) => [u.code, u.id]))
  }
  const id = unitIds.get(code)
  if (id === undefined) throw new Error(`unit ${code} is not seeded`)
  return id
}

type QuotationOpts = {
  client: SeedClient
  lines: SeedLine[]
  discountPct?: number
  shippingCost?: number
  notes?: string
  vesselName?: string
  validityDays?: number
  clientRefNo?: string
}

// Unlinked items use fallbackVendor.
async function quotationBody(
  opts: QuotationOpts,
  fallbackVendor?: number,
): Promise<Record<string, unknown>> {
  const pcs = await unitId("PCS")
  return {
    paymentTerms: "30 days",
    validityDays: opts.validityDays ?? 30,
    discountPct: String(opts.discountPct ?? 0),
    shippingAddress: "Jl. Pelabuhan Raya No. 12, Tanjung Priok, Jakarta Utara",
    shippingDays: 7,
    shippingCost: opts.shippingCost ? String(opts.shippingCost) : undefined,
    notes: opts.notes,
    vesselName: opts.vesselName,
    clientRefNo: opts.clientRefNo,
    items: opts.lines.map((l) => ({
      ...("item" in l
        ? {
            // Different request names text only.
            requestedItemId: l.requested ? undefined : l.item.id,
            requestedImpa: l.requested ? undefined : l.item.impaCode,
            requestedName: l.requested ?? l.item.name,
            offeredItemId: l.item.id,
            vendorProductId: l.item.vendorProductId,
            vendorId: l.item.vendorProductId === undefined ? fallbackVendor : undefined,
          }
        : { requestedName: l.freeText }),
      qty: String(l.qty),
      unitId: pcs,
      sellingPrice: String(l.price),
      costPrice: String(
        l.cost ?? ("item" in l ? (l.item.cost ?? Math.max(1, Math.round(l.price / 2))) : 0),
      ),
      shipDestination: l.dest ?? "Jl. Pelabuhan Raya No. 12, Tanjung Priok, Jakarta Utara",
      isAvailable: l.noOffer ? false : undefined,
      isChecked: l.unchecked ? false : undefined,
    })),
  }
}

// Per-test rows, undone later.
export class SalesSeed {
  readonly prefix = uniquePrefix()
  private seq = 0
  private readonly clients: number[] = []
  private readonly vendors: number[] = []
  private readonly items: number[] = []
  private readonly quotations: number[] = []

  // Prefixed name, unique per call.
  name(label: string): string {
    this.seq += 1
    return `${this.prefix} ${label} ${this.seq}`
  }

  // Letters only, so nothing matches by number.
  unknownName(word: string): string {
    const tag = this.prefix
      .slice(3)
      .toLowerCase()
      .replace(/\d/g, (d) => "qrstuvwxyz"[Number(d)])
    return `Qzvx ${tag} ${word}`
  }

  // Complete by default, passes the gate.
  async client(
    opts: { complete?: boolean; label?: string; name?: string } = {},
  ): Promise<SeedClient> {
    const complete = opts.complete ?? true
    const name = opts.name ?? this.name(opts.label ?? "Klien")
    const created = await api<{ id: number; number: string }>("POST", "/clients", {
      name,
      countryCode: "IDN",
      npwp: complete ? "0123456789012345" : null,
      address: complete ? "Jl. Pelabuhan Raya No. 12, Tanjung Priok, Jakarta Utara" : null,
      email: null,
      tkuId: null,
    })
    this.clients.push(created.id)
    let contactId: number | undefined
    // Contact emails are unique across every client.
    const contactEmail = complete
      ? `${this.prefix.toLowerCase()}.${this.seq}@example.com`
      : undefined
    if (complete) {
      const contact = await api<{ id: number }>("POST", `/clients/${created.id}/contacts`, {
        name: `${this.prefix} Narahubung`,
        email: contactEmail,
        phone: "81234567890",
        title: "Purchasing",
        countryCode: "IDN",
      })
      contactId = contact.id
    }
    return { id: created.id, name, number: created.number, contactId, contactEmail }
  }

  async vendor(opts: { complete?: boolean; label?: string } = {}): Promise<SeedVendor> {
    const complete = opts.complete ?? true
    const name = this.name(opts.label ?? "Vendor")
    const created = await api<{ id: number }>("POST", "/vendors", {
      name,
      storeUrl: SEED_STORE_URL,
      location: complete ? "Surabaya" : null,
      email: complete ? "vendor@example.com" : null,
      phone: complete ? "81298765432" : null,
    })
    this.vendors.push(created.id)
    return { id: created.id, name }
  }

  // Catalog item, optionally vendor-linked.
  async item(
    opts: { vendor?: SeedVendor; cost?: number; label?: string; name?: string; unit?: string } = {},
  ): Promise<SeedItem> {
    const name = opts.name ?? this.name(opts.label ?? "Produk")
    const impaCode = await uniqueImpa()
    const created = await api<{ id: number }>("POST", "/items", {
      name,
      impaCode,
      defaultUnitId: await unitId(opts.unit ?? "PCS"),
      description: null,
    })
    this.items.push(created.id)
    let vendorProductId: number | undefined
    if (opts.vendor) {
      const link = await api<{ id?: number; vendorProductId?: number }>(
        "POST",
        `/items/${created.id}/vendors`,
        {
          vendorId: opts.vendor.id,
          vendorSku: `${this.prefix}-SKU`,
          costPrice: String(opts.cost ?? 100000),
          productUrl: null,
        },
      )
      vendorProductId = link.vendorProductId ?? link.id
    }
    const cost = opts.vendor ? (opts.cost ?? 100000) : undefined
    return { id: created.id, name, impaCode, vendorProductId, cost }
  }

  // Extra contact for a client.
  async contact(client: SeedClient, name: string): Promise<number> {
    const created = await api<{ id: number }>("POST", `/clients/${client.id}/contacts`, {
      name,
      email: `${this.prefix.toLowerCase()}.k${++this.seq}@example.com`,
      phone: "81355500011",
      countryCode: "IDN",
    })
    return created.id
  }

  // Extra vendor offer for item.
  async linkVendor(item: SeedItem, vendor: SeedVendor, cost: number): Promise<void> {
    await api("POST", `/items/${item.id}/vendors`, {
      vendorId: vendor.id,
      costPrice: String(cost),
    })
  }

  // Lines carry the address for the gate.
  private fallbackVendor?: SeedVendor

  // Created once, only when needed.
  private async fallbackVendorFor(opts: QuotationOpts): Promise<number | undefined> {
    const needed = opts.lines.some((l) => "item" in l && l.item.vendorProductId === undefined)
    if (!needed) return undefined
    this.fallbackVendor ??= await this.vendor({ label: "Vendor Cadangan" })
    return this.fallbackVendor.id
  }

  async quotation(opts: QuotationOpts): Promise<QuotationDetail> {
    const created = await api<{ id: number }>("POST", "/quotations", {
      companyClientId: opts.client.id,
      contactId: opts.client.contactId,
      ...(await quotationBody(opts, await this.fallbackVendorFor(opts))),
    })
    this.quotations.push(created.id)
    return this.getQuotation(created.id)
  }

  // Adds lines and saves the header.
  async extendQuotation(id: number, opts: QuotationOpts): Promise<void> {
    const { items, ...header } = await quotationBody(opts, await this.fallbackVendorFor(opts))
    await api("POST", `/quotations/${id}/lines`, { items })
    await api("POST", `/quotations/${id}/locks`, { part: "header" })
    await api("PUT", `/quotations/${id}/header`, header)
    await api("DELETE", `/quotations/${id}/locks/header`)
  }

  getQuotation(id: number): Promise<QuotationDetail> {
    return api<QuotationDetail>("GET", `/quotations/${id}`)
  }

  // Moves send the version just read.
  async ifMatch(id: number): Promise<Record<string, string>> {
    return { "If-Match": String((await this.getQuotation(id)).rowVersion) }
  }

  async send(id: number): Promise<void> {
    await api("POST", `/quotations/${id}/send`, undefined, await this.ifMatch(id))
  }

  async setQuotationStatus(id: number, status: string, note?: string): Promise<void> {
    await api("PATCH", `/quotations/${id}/status`, { status, note }, await this.ifMatch(id))
  }

  // Null poNumber leaves the PO without a number.
  async accept(id: number, opts: { poNumber?: string | null } = {}): Promise<PurchaseOrder> {
    await this.send(id)
    await this.setQuotationStatus(id, "accepted")
    const po = await this.poByQuotation(id)
    if (opts.poNumber === null) return po
    await this.setPoNumber(po, opts.poNumber ?? `${this.prefix}-PO-${po.id}`)
    return this.poByQuotation(id)
  }

  // Needs the version po was read at.
  async setPoNumber(po: PurchaseOrder, poNumber: string): Promise<void> {
    await api(
      "PATCH",
      `/purchase-orders/${po.id}/details`,
      { poNumber, poDate: po.poDate.slice(0, 10) },
      { "If-Match": String(po.rowVersion) },
    )
  }

  async revise(id: number, note?: string): Promise<number> {
    const { id: draft } = await api<{ id: number }>(
      "POST",
      `/quotations/${id}/revise`,
      { note },
      await this.ifMatch(id),
    )
    this.quotations.push(draft)
    return draft
  }

  poByQuotation(quotationId: number): Promise<PurchaseOrder> {
    return api<PurchaseOrder>("GET", `/purchase-orders/by-quotation/${quotationId}`)
  }

  attachPoFile(
    po: PurchaseOrder,
    fileName = "po-klien.pdf",
    content?: PoFileContent,
  ): Promise<void> {
    return uploadPoFile(adminToken(), po.id, fileName, content)
  }

  // File, work, deliver, invoice follows.
  async deliver(po: PurchaseOrder): Promise<InvoiceDetail> {
    await this.attachPoFile(po)
    await this.setPoStatus(po.id, "ON_PROGRESS")
    await this.setPoStatus(po.id, "DELIVERED")
    return api("GET", `/invoices/by-quotation/${po.quotationId}`)
  }

  // Ubah PO is what stores notes.
  async setPoNotes(po: PurchaseOrder, notes: string): Promise<PurchaseOrder> {
    const path = `/purchase-orders/${po.id}/items`
    const lines = await api<PurchaseOrderItemRow[]>("GET", path)
    const ship = lines.find((l) => l.itemType === "shipping")
    const body = {
      discountPct: po.discountPct,
      notes,
      shippingAddress: ship?.shipDestination,
      shippingDays: ship?.shippingDays,
      shippingCost: ship?.sellingPrice,
      items: lines.filter((l) => l.itemType === "product"),
    }
    await api("PUT", path, body, { "If-Match": String(po.rowVersion) })
    return this.poByQuotation(po.quotationId)
  }

  async setPoStatus(poId: number, status: string, note?: string): Promise<void> {
    await api("PATCH", `/purchase-orders/${poId}/status`, { status, note })
  }

  // Cancel open documents, deactivate master rows.
  async cleanup(): Promise<void> {
    const note = "Pembersihan data e2e"
    for (const id of [...this.quotations].reverse()) {
      const q = await this.getQuotation(id).catch(() => null)
      if (!q) continue
      if (q.status === "accepted") {
        const po = await this.poByQuotation(id).catch(() => null)
        if (po?.allowedTransitions.some((t) => t.to === "CANCELLED")) {
          await this.setPoStatus(po.id, "CANCELLED", note)
        } else if (po?.status === "DELIVERED") {
          // Void the open invoice.
          const inv = await api<{ id: number; status: string }>(
            "GET",
            `/invoices/by-quotation/${id}`,
          ).catch(() => null)
          if (inv && ["draft", "sent", "overdue"].includes(inv.status)) {
            await api("PATCH", `/invoices/${inv.id}/status`, { status: "cancelled", note })
          }
        }
      } else if (q.allowedTransitions.some((t) => t.to === "cancelled")) {
        await this.setQuotationStatus(id, "cancelled", note)
      }
    }
    for (const id of this.items) await deactivate("item", id)
    for (const id of this.vendors) await deactivate("vendor", id)
    for (const id of this.clients) await deactivate("client", id)
  }

  // Tracked for cleanup like seeded quotations.
  async adoptNewestQuotation(client: SeedClient): Promise<number> {
    const rows = await api<{ id: number; companyName: string }[]>(
      "GET",
      `/quotations?q=${encodeURIComponent(client.name)}`,
    )
    const ids = rows.filter((r) => r.companyName === client.name).map((r) => r.id)
    if (ids.length === 0) throw new Error(`no quotation for ${client.name}`)
    const id = Math.max(...ids)
    if (!this.quotations.includes(id)) this.quotations.push(id)
    return id
  }

  async adopt(kind: "client" | "vendor" | "item", name: string): Promise<number> {
    const path = { client: "/clients", vendor: "/vendors", item: "/items" }[kind]
    const rows = await api<{ id: number; name: string }[]>(
      "GET",
      `${path}?q=${encodeURIComponent(name)}`,
    )
    const row = rows.find((r) => r.name === name)
    if (!row) throw new Error(`${kind} ${name} was not created`)
    this.track(kind, row.id)
    return row.id
  }

  // Track a row for cleanup.
  track(kind: "client" | "vendor" | "item" | "quotation", id: number): void {
    const list = {
      client: this.clients,
      vendor: this.vendors,
      item: this.items,
      quotation: this.quotations,
    }[kind]
    if (!list.includes(id)) list.push(id)
  }
}

// Rupiah as detail pages print.
export function rupiah(n: number): string {
  return `Rp${n.toLocaleString("id-ID")}`
}

// Numeric id from a path.
export function idFrom(href: string | null): number {
  const m = href?.match(/\/(\d+)(?:\/[a-z]+)?\/?$/)
  if (!m) throw new Error(`no id in ${href}`)
  return Number(m[1])
}

// Smallest PDF the policy accepts.
const pdfText =
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"

// Transparent PNG of 1x1.
export const tinyPng = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    "base64",
  ),
)

export type PoFileContent = { body: string | Uint8Array<ArrayBuffer>; type: string }

const pdfContent: PoFileContent = { body: pdfText, type: "application/pdf" }

// Upload must really exist before attach.
export async function uploadPoFile(
  token: string,
  poId: number,
  fileName = "po-klien.pdf",
  content: PoFileContent = pdfContent,
): Promise<void> {
  const authed = async (what: string, path: string, init: RequestInit, type: string) => {
    const res = await fetch(`${apiURL}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, "content-type": type },
    })
    if (!res.ok) throw new Error(`${what}: ${res.status} ${await res.text()}`)
    return res
  }
  const presign = (await (
    await authed(
      "presign PO file",
      `/purchase-orders/${poId}/upload-url?fileName=${encodeURIComponent(fileName)}`,
      {},
      "application/json",
    )
  ).json()) as { uploadUrl: string; objectKey: string }
  await authed(
    `upload ${fileName}`,
    presign.uploadUrl,
    { method: "PUT", body: content.body },
    content.type,
  )
  await authed(
    "attach PO file",
    `/purchase-orders/${poId}/file`,
    {
      method: "PATCH",
      body: JSON.stringify({
        fileName,
        fileSize: Buffer.byteLength(content.body),
        objectKey: presign.objectKey,
      }),
    },
    "application/json",
  )
}

// Only psql writes legacy_no.
export function setQuotationLegacyNo(id: number, legacyNo: string): void {
  const dsn = process.env.DATABASE_URL
  if (!dsn) throw new Error("DATABASE_URL must name the database the API under test uses")
  execFileSync(
    "psql",
    [dsn, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-v", `id=${id}`, "-v", `legacy=${legacyNo}`],
    { input: "UPDATE quotations SET legacy_no = :'legacy' WHERE id = :id;\n" },
  )
}

// Clears Link Toko via psql.
export function clearVendorStoreUrl(id: number): void {
  const dsn = process.env.DATABASE_URL
  if (!dsn) throw new Error("DATABASE_URL must name the database the API under test uses")
  execFileSync("psql", [dsn, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-v", `id=${id}`], {
    input: "UPDATE vendors SET store_url = NULL WHERE id = :id;\n",
  })
}

// PDF payload for file inputs.
export function pdfFile(name: string): { name: string; mimeType: string; buffer: Buffer } {
  return { name, mimeType: "application/pdf", buffer: Buffer.from(pdfText) }
}

// Deactivation is the undo.
export async function deactivate(kind: "client" | "vendor" | "item", id: number): Promise<void> {
  const path = `${{ client: "/clients", vendor: "/vendors", item: "/items" }[kind]}/${id}`
  const row = await api<Record<string, unknown>>("GET", path).catch((err: ApiError) => {
    if (err.status === 404) return null
    throw err
  })
  if (row) await api("PUT", path, { ...row, isActive: false })
}

// Imported rows may lack both channels.
export function insertUnreachableContact(clientId: number, name: string): number {
  const dsn = process.env.DATABASE_URL
  if (!dsn) throw new Error("DATABASE_URL must name the database the API under test uses")
  const out = execFileSync(
    "psql",
    [
      dsn,
      "-X",
      "-q",
      "-t",
      "-A",
      "-v",
      "ON_ERROR_STOP=1",
      "-v",
      `cid=${clientId}`,
      "-v",
      `name=${name}`,
    ],
    {
      input:
        "INSERT INTO company_contacts (company_id, name, created_by, updated_by) VALUES (:cid, :'name', 1, 1) RETURNING id;\n",
    },
  )
  return Number(String(out).trim())
}

// Clear units through psql.
export function clearPoLineUnits(poId: number): void {
  const dsn = process.env.DATABASE_URL
  if (!dsn) throw new Error("DATABASE_URL must name the database the API under test uses")
  execFileSync("psql", [dsn, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-v", `po=${poId}`], {
    input:
      "UPDATE purchase_order_items SET unit_id = NULL WHERE po_id = :po AND item_type = 'product';\n",
  })
}
