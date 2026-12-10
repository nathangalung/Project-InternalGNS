// Ref-counted lock on whichever element scrolls.

type LockTarget = {
  offsetWidth: number
  clientWidth: number
  style: { overflow: string; paddingRight: string }
}

let count = 0
let locked: { el: LockTarget; overflow: string; paddingRight: string } | null = null

export function lockScroll(el: LockTarget | null): () => void {
  count += 1
  if (count === 1 && el) {
    const gutter = el.offsetWidth - el.clientWidth
    locked = { el, overflow: el.style.overflow, paddingRight: el.style.paddingRight }
    el.style.overflow = "hidden"
    if (gutter > 0) el.style.paddingRight = `${gutter}px`
  }
  let released = false
  return () => {
    if (released) return
    released = true
    count -= 1
    if (count === 0 && locked) {
      locked.el.style.overflow = locked.overflow
      locked.el.style.paddingRight = locked.paddingRight
      locked = null
    }
  }
}

// Test-only lock observation.
export function scrollLockCount(): number {
  return count
}
