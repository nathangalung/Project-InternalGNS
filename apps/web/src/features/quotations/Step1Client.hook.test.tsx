import { afterEach, describe, expect, it, vi } from "vitest"
import { ui } from "@/lib/ui"
import { button, byRole, click, mount, unmount } from "@/test/dom"
import Step1Client from "./Step1Client"

const base = {
  search: "pt",
  setSearch: vi.fn(),
  filteredClients: [],
  selectedClient: "",
  setSelectedClient: vi.fn(),
  setShowClientAdd: vi.fn(),
}

afterEach(unmount)

describe("Step1Client lookup", () => {
  it("says the client list failed and retries it", async () => {
    const failure = { onRetry: vi.fn(), retrying: false }
    await mount(<Step1Client {...base} clientsFailure={failure} />)
    expect(byRole("alert").map((a) => a.textContent)).toEqual([
      "Gagal memuat daftar klien.Coba Lagi",
    ])
    await click(button("Coba Lagi"))
    expect(failure.onRetry).toHaveBeenCalledTimes(1)
  })

  // Fill alone hardly shows focus.
  it("marks the focused search as other fields do", async () => {
    await mount(<Step1Client {...base} />)
    expect(document.querySelector('[aria-label="Cari klien"]')?.className).toContain(ui.fieldFocus)
  })

  it("shows no error while the list loads fine", async () => {
    await mount(<Step1Client {...base} />)
    expect(byRole("alert")).toEqual([])
  })
})
