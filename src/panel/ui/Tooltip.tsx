import { useEffect, useLayoutEffect, useRef, useState } from 'react'

type Tip = { text: string; keys: string | null; anchor: DOMRect }

const SHOW_DELAY = 450
// After one tooltip, the next shows at once: the person is reading the controls one by one.
const WARM_FOR = 400
const GAP = 6
const EDGE = 6
// "Switch branch (⌘B)": a last group in parentheses with no space in it is a shortcut.
const SHORTCUT = /^(.*\S)\s+\((\S+)\)$/s

/**
 * One tooltip for the whole panel. It shows the `data-tip` of the control under the pointer or
 * with the keyboard focus, and draws a shortcut at the end of the text as keys.
 */
export function TooltipHost() {
  const [tip, setTip] = useState<Tip | null>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let current: Element | null = null
    let hiddenAt = 0

    const show = (element: Element) => {
      const text = element.getAttribute('data-tip')
      if (!text || !element.isConnected) return
      const match = SHORTCUT.exec(text)
      setTip({
        text: match?.[1] ?? text,
        keys: match?.[2] ?? null,
        anchor: element.getBoundingClientRect()
      })
    }
    const hide = () => {
      clearTimeout(timer)
      if (current) hiddenAt = performance.now()
      current = null
      setTip(null)
    }
    const target = (event: Event) =>
      event.target instanceof Element ? event.target.closest('[data-tip]') : null

    const onOver = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      const element = target(event)
      if (element === current) return
      const warm = current !== null || performance.now() - hiddenAt < WARM_FOR
      hide()
      if (!element) return
      current = element
      timer = setTimeout(() => show(element), warm ? 0 : SHOW_DELAY)
    }
    const onFocus = (event: FocusEvent) => {
      const element = target(event)
      if (!element?.matches(':focus-visible')) return
      hide()
      current = element
      show(element)
    }

    document.addEventListener('pointerover', onOver)
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', hide)
    document.addEventListener('pointerdown', hide, true)
    document.addEventListener('keydown', hide, true)
    document.addEventListener('scroll', hide, true)
    document.addEventListener('pointerleave', hide)
    window.addEventListener('blur', hide)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('pointerover', onOver)
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', hide)
      document.removeEventListener('pointerdown', hide, true)
      document.removeEventListener('keydown', hide, true)
      document.removeEventListener('scroll', hide, true)
      document.removeEventListener('pointerleave', hide)
      window.removeEventListener('blur', hide)
    }
  }, [])

  // Under the control, centered on it; above when there is no room, and never past an edge.
  useLayoutEffect(() => {
    const element = box.current
    if (!tip || !element) return
    const { width, height } = element.getBoundingClientRect()
    const { anchor } = tip
    const below = anchor.bottom + GAP + height <= window.innerHeight - EDGE
    const top = below ? anchor.bottom + GAP : Math.max(EDGE, anchor.top - GAP - height)
    const centered = anchor.left + anchor.width / 2 - width / 2
    const left = Math.max(EDGE, Math.min(window.innerWidth - width - EDGE, centered))
    element.style.insetBlockStart = `${Math.round(top)}px`
    element.style.insetInlineStart = `${Math.round(left)}px`
  }, [tip])

  if (!tip) return null
  return (
    <div ref={box} className="tooltip" role="tooltip">
      <span className="tooltip-text">{tip.text}</span>
      {tip.keys ? <span className="kbd">{tip.keys}</span> : null}
    </div>
  )
}
