import { afterEach, describe, expect, it, vi } from "vitest"

import { pasteSingleLine } from "./single-line"

function paste(el: HTMLElement, text: string) {
  const e = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent
  Object.defineProperty(e, "clipboardData", { value: { getData: () => text } })
  el.dispatchEvent(e)
  return e
}

describe("pasteSingleLine", () => {
  document.addEventListener("paste", pasteSingleLine, true)
  afterEach(() => {
    document.body.innerHTML = ""
  })

  it("pastes lines into an input with spaces", () => {
    const input = document.createElement("input")
    document.body.append(input)
    input.value = "Req: "
    input.setSelectionRange(5, 5)
    const onInput = vi.fn()
    input.addEventListener("input", onInput)
    const e = paste(input, "Series 6200ZZ\nBALL BEARING 6205ZZ")
    expect(e.defaultPrevented).toBe(true)
    expect(input.value).toBe("Req: Series 6200ZZ BALL BEARING 6205ZZ")
    expect(onInput).toHaveBeenCalledOnce()
  })

  it("leaves single line text to the browser", () => {
    const input = document.createElement("input")
    document.body.append(input)
    expect(paste(input, "Tali PP").defaultPrevented).toBe(false)
  })

  it("leaves a textarea alone", () => {
    const area = document.createElement("textarea")
    document.body.append(area)
    expect(paste(area, "a\nb").defaultPrevented).toBe(false)
  })

  it("leaves a number input alone", () => {
    const input = document.createElement("input")
    input.type = "number"
    document.body.append(input)
    expect(paste(input, "1\n2").defaultPrevented).toBe(false)
  })

  it("reads a missing clipboard as empty", () => {
    const input = document.createElement("input")
    document.body.append(input)
    const e = new Event("paste", { bubbles: true, cancelable: true })
    input.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(false)
  })
})
