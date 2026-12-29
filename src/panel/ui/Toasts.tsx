import { CircleAlert, CircleCheck, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { dismissToast, type Toast, useStore } from '../state/store'

export function Toasts() {
  const toasts = useStore((state) => state.toasts)
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((item) => (
        <ToastItem key={item.id} item={item} />
      ))}
    </div>
  )
}

function ToastItem({ item }: { item: Toast }) {
  const [paused, setPaused] = useState(false)
  const duration = item.action ? 9000 : item.tone === 'error' ? 6000 : 4000

  useEffect(() => {
    if (paused) return
    const timer = setTimeout(() => dismissToast(item.id), duration)
    return () => clearTimeout(timer)
  }, [item.id, duration, paused])

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: pausing auto-dismiss on hover or focus keeps Undo reachable
    <div
      className="toast"
      role={item.tone === 'error' ? 'alert' : 'status'}
      data-tone={item.tone}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {item.tone === 'error' ? (
        <CircleAlert size={14} className="toast-icon" aria-hidden />
      ) : item.tone === 'success' ? (
        <CircleCheck size={14} className="toast-icon" aria-hidden />
      ) : null}
      <span className="toast-text">{item.text}</span>
      {item.action ? (
        <button
          type="button"
          className="toast-action"
          onClick={() => {
            dismissToast(item.id)
            item.action?.run()
          }}
        >
          {item.action.label}
        </button>
      ) : null}
      <button
        type="button"
        className="icon-button"
        aria-label="Dismiss"
        onClick={() => dismissToast(item.id)}
      >
        <X size={12} />
      </button>
    </div>
  )
}
