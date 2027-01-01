import { QueryClientProvider } from "@tanstack/react-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { button, click, mount, rerender, unmount } from "@/test/dom"
import { testQueryClient } from "@/test/query"
import type { QuotationTransition } from "@/types/api"
import * as api from "../api"
import ReviseModal from "./ReviseModal"
import TransitionModal from "./TransitionModal"

vi.mock("../api")
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/hooks/useNavTrail", () => ({ useTrailState: () => ({}) }))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const accept = { to: "accepted", label: "Disetujui", requiresNote: false } as QuotationTransition
const close = () => {}

afterEach(unmount)

describe("a quotation changed while the dialog is open", () => {
  it.each([
    [
      "moves",
      () => vi.mocked(api.changeStatus),
      2,
      (v: number) => (
        <TransitionModal
          quotationId={5}
          rowVersion={v}
          current="Dikirim"
          transition={accept}
          onClose={close}
        />
      ),
    ],
    [
      "revises",
      () => vi.mocked(api.revise),
      1,
      (v: number) => <ReviseModal quotationId={5} version={1} rowVersion={v} onClose={close} />,
    ],
  ] as const)("%s only the version the owner saw", async (_name, call, at, dialog) => {
    vi.mocked(api.revise).mockResolvedValue({ id: 6 } as never)
    const qc = testQueryClient()
    const page = (v: number) => <QueryClientProvider client={qc}>{dialog(v)}</QueryClientProvider>
    await mount(page(3))
    await rerender(page(4))
    const buttons = [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")]
    await click(buttons[buttons.length - 1] ?? button("Simpan"))
    expect(call().mock.calls[0]?.[at]).toBe(3)
  })
})
