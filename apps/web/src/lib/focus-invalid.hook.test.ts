import { beforeEach, describe, expect, it } from "vitest"
import { focusInvalid } from "./focus-invalid"

const frame = () => new Promise((r) => requestAnimationFrame(r))
const id = () => document.activeElement?.id

describe("focusInvalid", () => {
  beforeEach(() => {
    document.body.innerHTML = ""
  })

  it("picks the first refused field of the page", async () => {
    document.body.innerHTML = `<main><input id="ok"><input id="a" aria-invalid="true"><input id="b" aria-invalid="true"></main>`
    focusInvalid()
    await frame()
    expect(id()).toBe("a")
  })

  it("stays inside the open dialog", async () => {
    document.body.innerHTML = `<main><input id="a" aria-invalid="true"></main><div role="dialog"><input id="c" aria-invalid="true"></div>`
    focusInvalid()
    await frame()
    expect(id()).toBe("c")
  })

  it("moves nothing when nothing is refused", async () => {
    document.body.innerHTML = `<input id="a">`
    focusInvalid()
    await frame()
    expect(id()).toBe("")
  })
})
