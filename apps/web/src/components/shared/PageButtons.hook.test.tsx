import { afterEach, expect, it } from "vitest"
import { button, mount, unmount } from "@/test/dom"
import PageButtons from "./PageButtons"

afterEach(unmount)

it("fades the arrow that leads nowhere", async () => {
  await mount(<PageButtons currentPage={1} totalPages={3} onPage={() => {}} />)
  const previous = button("Halaman sebelumnya")
  expect(previous.disabled).toBe(true)
  expect(previous.className).toContain("disabled:opacity-40")
  expect(button("Halaman berikutnya").disabled).toBe(false)
})
