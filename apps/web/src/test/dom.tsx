import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import "./renderHook"

// Mounts in main, drives events via act().

let root: Root | null = null

export async function mount(node: ReactNode): Promise<void> {
  const main = document.createElement("main")
  document.body.append(main)
  root = createRoot(main)
  await act(async () => {
    root?.render(node)
  })
}

// New props, same mounted tree.
export async function rerender(node: ReactNode): Promise<void> {
  await act(async () => {
    root?.render(node)
  })
}

export async function unmount(): Promise<void> {
  await act(async () => root?.unmount())
  root = null
  document.body.replaceChildren()
}

// Key press on the focused element.
export async function press(key: string, target?: Element | null): Promise<void> {
  const el = target ?? document.activeElement ?? document.body
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
    el.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true }))
  })
  await settle()
}

// Types so React sees the change.
export async function type(
  input: HTMLInputElement | HTMLTextAreaElement,
  text: string,
): Promise<void> {
  await act(async () => {
    input.focus()
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set
    setter?.call(input, text)
    // A browser sends InputEvent, not Event.
    input.dispatchEvent(
      new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }),
    )
  })
  await settle()
}

// Full pointer click sequence.
export async function click(el: Element): Promise<void> {
  await act(async () => {
    const init = { bubbles: true, cancelable: true, button: 0 }
    el.dispatchEvent(new PointerEvent("pointerdown", { ...init, pointerType: "mouse" }))
    el.dispatchEvent(new MouseEvent("mousedown", init))
    el.dispatchEvent(new PointerEvent("pointerup", { ...init, pointerType: "mouse" }))
    el.dispatchEvent(new MouseEvent("mouseup", init))
    el.dispatchEvent(new MouseEvent("click", init))
  })
  await settle()
}

// Let timers and frames run.
export async function settle(ms = 20): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

export function byRole(role: string, name?: string | RegExp): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`[role="${role}"]`)].filter((el) => {
    if (name === undefined) return true
    const text = accessibleName(el)
    return typeof name === "string" ? text === name : name.test(text)
  })
}

// Name from aria, label, text.
function accessibleName(el: HTMLElement): string {
  const ids = el.getAttribute("aria-labelledby")
  if (ids) {
    return ids
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
      .join(" ")
      .trim()
  }
  const label = el.getAttribute("aria-label")
  if (label) return label
  if (el.id) {
    const lbl = document.querySelector(`label[for="${el.id}"]`)
    if (lbl) return lbl.textContent?.trim() ?? ""
  }
  return el.textContent?.trim() ?? ""
}

// Native button by its text.
export function button(name: string): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find((b) => accessibleName(b) === name)
  if (!found) throw new Error(`no button ${name}`)
  return found
}
