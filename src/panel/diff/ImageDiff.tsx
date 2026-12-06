import { type PointerEvent, useRef, useState } from 'react'
import type { FileDiff } from '../../shared/model'
import { formatBytes } from '../lib/format'

type Mode = 'side' | 'swipe' | 'onion'

const MODES: { mode: Mode; label: string }[] = [
  { mode: 'side', label: '2-up' },
  { mode: 'swipe', label: 'Swipe' },
  { mode: 'onion', label: 'Onion skin' }
]

const size = (bytes: number | null) => (bytes === null ? '' : ` · ${formatBytes(bytes)}`)

type Dim = { w: number; h: number } | null
const dims = (d: Dim) => (d ? ` · ${d.w}×${d.h}` : '')

/** Before and after of an image, compared side by side, with a swipe handle or as a fade. */
export function ImageDiff({ diff }: { diff: Extract<FileDiff, { kind: 'image' }> }) {
  const [mode, setMode] = useState<Mode>('side')
  // 0 = Before (old), 100 = After (new) across both Swipe and Onion modes.
  const [amount, setAmount] = useState(50)
  const [oldDim, setOldDim] = useState<Dim>(null)
  const [newDim, setNewDim] = useState<Dim>(null)
  const stackRef = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const { oldImage, newImage, oldSize, newSize } = diff

  const updateFromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = stackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return
    const pct = Math.round(
      Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100))
    )
    setAmount(pct)
  }

  if (!oldImage && !newImage) {
    return (
      <div className="diff-message">
        <p>The image is too large to preview.</p>
        {oldSize !== null || newSize !== null ? (
          <p className="muted">
            {oldSize !== null ? formatBytes(oldSize) : 'New'} →{' '}
            {newSize !== null ? formatBytes(newSize) : 'Deleted'}
          </p>
        ) : null}
      </div>
    )
  }
  if (!oldImage || !newImage) {
    const src = newImage ?? oldImage ?? ''
    const modifiedTooLarge = oldSize !== null && newSize !== null
    const label = modifiedTooLarge
      ? newImage
        ? `After${size(newSize)}${dims(newDim)} (Before is too large to preview${size(oldSize)})`
        : `Before${size(oldSize)}${dims(oldDim)} (After is too large to preview${size(newSize)})`
      : newImage
        ? `Added${size(newSize)}${dims(newDim)}`
        : `Deleted${size(oldSize)}${dims(oldDim)}`
    return (
      <div className="image-diff">
        <figure className="image-side" data-side={newImage ? 'new' : 'old'}>
          <figcaption>{label}</figcaption>
          <img
            src={src}
            alt={newImage ? 'After' : 'Before'}
            onLoad={(event) => {
              const target = event.currentTarget
              const d = { w: target.naturalWidth, h: target.naturalHeight }
              if (newImage) setNewDim(d)
              else setOldDim(d)
            }}
          />
        </figure>
      </div>
    )
  }

  return (
    <div className="image-compare">
      <div className="image-toolbar">
        <div className="segmented segmented-text" role="group" aria-label="Compare mode">
          {MODES.map((item) => (
            <button
              key={item.mode}
              type="button"
              aria-pressed={mode === item.mode}
              onClick={() => setMode(item.mode)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {mode !== 'side' ? (
          <div className="image-slider-group">
            <span className="muted">Before</span>
            <input
              className="image-slider"
              type="range"
              min={0}
              max={100}
              value={amount}
              aria-label={
                mode === 'swipe' ? 'Swipe between before and after' : 'Fade from before to after'
              }
              onChange={(event) => setAmount(Number(event.target.value))}
            />
            <span className="muted">After</span>
          </div>
        ) : null}
      </div>
      {mode === 'side' ? (
        <div className="image-diff">
          <figure className="image-side" data-side="old">
            <figcaption>
              Before{size(oldSize)}
              {dims(oldDim)}
            </figcaption>
            <img
              src={oldImage}
              alt="Before"
              onLoad={(event) =>
                setOldDim({
                  w: event.currentTarget.naturalWidth,
                  h: event.currentTarget.naturalHeight
                })
              }
            />
          </figure>
          <figure className="image-side" data-side="new">
            <figcaption>
              After{size(newSize)}
              {dims(newDim)}
            </figcaption>
            <img
              src={newImage}
              alt="After"
              onLoad={(event) =>
                setNewDim({
                  w: event.currentTarget.naturalWidth,
                  h: event.currentTarget.naturalHeight
                })
              }
            />
          </figure>
        </div>
      ) : (
        <div className="image-diff">
          <div
            ref={stackRef}
            className="image-stack"
            data-mode={mode}
            onPointerDown={(event) => {
              if (mode !== 'swipe' || event.button !== 0) return
              dragging.current = true
              event.currentTarget.setPointerCapture(event.pointerId)
              updateFromPointer(event)
            }}
            onPointerMove={(event) => {
              if (dragging.current) updateFromPointer(event)
            }}
            onPointerUp={() => {
              dragging.current = false
            }}
            onPointerCancel={() => {
              dragging.current = false
            }}
          >
            {/* Both images clip symmetrically in Swipe so transparent pixels never bleed through. */}
            <img
              src={oldImage}
              alt="Before"
              draggable={false}
              style={mode === 'swipe' ? { clipPath: `inset(0 0 0 ${amount}%)` } : { opacity: 1 }}
            />
            <img
              src={newImage}
              alt="After"
              draggable={false}
              style={
                mode === 'swipe'
                  ? { clipPath: `inset(0 ${100 - amount}% 0 0)` }
                  : { opacity: amount / 100 }
              }
            />
            {mode === 'swipe' ? (
              <span className="image-handle" style={{ insetInlineStart: `${amount}%` }} />
            ) : null}
          </div>
        </div>
      )}
    </div>
  )
}
