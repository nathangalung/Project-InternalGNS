import type { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { type ReactNode, useEffect, useRef, useState } from "react"
import {
  Dialog,
  DialogBody,
  DialogCloseButton,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { closeDecision, isTopModal, popModal, pushModal } from "./modalStack"
import { lockScroll } from "./scrollLock"

type ModalProps = {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  // Width override, default 672px.
  className?: string
}

// Open while mounted, callers unmount it.
export default function Modal({ title, onClose, children, footer, className }: ModalProps) {
  const popupRef = useRef<HTMLDivElement>(null)
  const tokenRef = useRef<symbol | null>(null)
  const typed = useRef(false)
  // Opener captured before children autofocus.
  const [opener] = useState(() => (typeof document === "undefined" ? null : document.activeElement))

  // Latest onClose without re-registering.
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  // Stack, scroll lock, focus return.
  useEffect(() => {
    const token = pushModal()
    tokenRef.current = token
    const release = lockScroll(document.querySelector("main"))
    return () => {
      popModal(token)
      tokenRef.current = null
      release()
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true })
      }
    }
  }, [opener])

  const onOpenChange = (open: boolean, details: DialogPrimitive.Root.ChangeEventDetails) => {
    const token = tokenRef.current
    const decision = closeDecision(
      open,
      details.reason,
      token !== null && isTopModal(token),
      typed.current,
    )
    if (decision === "cancel") details.cancel()
    if (decision === "close") onCloseRef.current()
  }

  // Autofocused child wins, else panel.
  const initialFocus = () => {
    const popup = popupRef.current
    return popup?.contains(document.activeElement) ? false : popup
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        ref={popupRef}
        aria-modal="true"
        onInput={() => {
          typed.current = true
        }}
        initialFocus={initialFocus}
        finalFocus={false}
        className={className}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogCloseButton />
        </DialogHeader>
        <DialogBody>{children}</DialogBody>
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  )
}
