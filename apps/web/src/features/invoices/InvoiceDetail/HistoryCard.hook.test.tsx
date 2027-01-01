import { afterEach, expect, it, vi } from "vitest"
import { click, mount, unmount } from "@/test/dom"
import HistoryCard from "./HistoryCard"

afterEach(unmount)

it("each row opens its own proof", async () => {
  const row = {
    changedAt: "2027-01-01T00:00:00Z",
    action: "Dikirim menjadi Dibayar",
    hasProof: true,
  }
  const open = vi.fn()
  await mount(
    <HistoryCard
      items={[
        { ...row, id: 11 },
        { ...row, id: 13 },
      ]}
      onViewProof={open}
    />,
  )
  for (const b of document.querySelectorAll("button")) await click(b)
  expect(open.mock.calls).toEqual([[11], [13]])
})
