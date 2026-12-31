import { afterEach, describe, expect, it, vi } from "vitest"
import { button, byRole, click, mount, unmount } from "@/test/dom"
import type { PoTransition } from "@/types/api"
import StatusBar, { statusHint } from "./StatusBar"

afterEach(unmount)

const moves: PoTransition[] = [
  { to: "ON_PROGRESS", label: "Dalam Progres", requiresNote: false },
  { to: "CANCELLED", label: "Dibatalkan", requiresNote: true },
]

function mountBar(selected: PoTransition | null, onSelect = vi.fn(), transitions = moves) {
  return mount(
    <StatusBar
      status="UPLOADED"
      selected={selected}
      transitions={transitions}
      saving={false}
      onSelect={onSelect}
      onSave={() => {}}
    />,
  )
}

describe("PO StatusBar menu", () => {
  it("checks the saved status until a move is chosen", async () => {
    await mountBar(null)
    await click(button("PO Diunggah"))
    const rows = byRole("menuitemradio")
    expect(rows.map((r) => r.textContent)).toEqual(["PO Diunggah", "Dalam Progres", "Dibatalkan"])
    expect(rows.map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false", "false"])
  })

  it("checks the pending move and passes picks up", async () => {
    const onSelect = vi.fn()
    await mountBar(moves[0], onSelect)
    await click(button("Dalam Progres"))
    const rows = byRole("menuitemradio")
    expect(rows[1].getAttribute("aria-checked")).toBe("true")
    await click(rows[0])
    expect(onSelect).toHaveBeenCalledWith(null)
    expect(byRole("menu")).toHaveLength(0)
  })

  it("locks a terminal status", async () => {
    await mountBar(null, vi.fn(), [])
    expect(button("PO Diunggah").disabled).toBe(true)
  })
})

describe("PO StatusBar copy", () => {
  it.each([
    ["DELIVERED", false, "Status ini sudah final dan tidak dapat diubah."],
    ["CANCELLED", false, "Status ini sudah final dan tidak dapat diubah."],
    ["UPLOADED", false, "Status PO ini hanya dapat dilihat."],
    ["PENDING", true, "Status berubah menjadi PO Diunggah setelah berkas PO diunggah."],
    ["ON_PROGRESS", true, "Ubah status PO sesuai dengan kondisi aktual."],
  ] as const)("%s with moves %s", (status, hasMoves, want) => {
    expect(statusHint(status, hasMoves)).toBe(want)
  })

  it("says why a numbered PO is not cancelled here", () => {
    expect(statusHint("ON_PROGRESS", true, false)).toContain("hanya Super Admin")
  })

  it("offers Simpan Data only once a move is picked", async () => {
    await mountBar(null)
    expect(button("Simpan Data").disabled).toBe(true)
    await unmount()
    await mountBar(moves[0])
    expect(button("Simpan Data").disabled).toBe(false)
  })

  it("offers the owner's cancel after delivery", async () => {
    const onCancel = vi.fn()
    await mount(
      <StatusBar
        status="DELIVERED"
        selected={null}
        transitions={[]}
        saving={false}
        onSelect={() => {}}
        onSave={() => {}}
        onCancelDelivered={onCancel}
      />,
    )
    expect(document.body.textContent).toContain("siapkan berita acaranya")
    await click(button("Batalkan PO"))
    expect(onCancel).toHaveBeenCalledOnce()
  })

  it("hides Simpan Data without moves", async () => {
    await mountBar(null, vi.fn(), [])
    expect([...document.querySelectorAll("button")].map((b) => b.textContent)).not.toContain(
      "Simpan Data",
    )
  })
})
