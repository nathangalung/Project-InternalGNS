// Shows the first refused field.
export function focusInvalid(): void {
  requestAnimationFrame(() => {
    const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]')
    const scope = dialogs[dialogs.length - 1] ?? document.querySelector("main") ?? document
    scope.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  })
}
