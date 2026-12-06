// Plugin frames refuse `navigator.clipboard`; `execCommand('copy')` still works inside a click
// or key press, which is where every copy in the panel starts.
export function copyText(text: string): boolean {
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const field = document.createElement('textarea')
  field.value = text
  field.setAttribute('readonly', '')
  field.style.position = 'fixed'
  field.style.top = '-9999px'
  field.style.left = '-9999px'
  field.style.opacity = '0'
  document.body.append(field)
  try {
    field.select()
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    field.remove()
    active?.focus({ preventScroll: true })
  }
}
