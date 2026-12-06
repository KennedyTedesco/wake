import { AlertTriangle, TerminalSquare } from 'lucide-react'
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { operation } from '../lib/bridge'
import {
  closeDialog,
  type Dialog,
  focusChanges,
  readyRepo,
  run,
  setTab,
  showFailure,
  sync,
  useStore
} from '../state/store'

export function DialogHost() {
  const dialog = useStore((state) => state.dialog)
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const element = ref.current
    if (!element) return
    if (dialog && !element.open) element.showModal()
    if (!dialog && element.open) element.close()
  }, [dialog])

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={dialog ? titleId : undefined}
      onClose={closeDialog}
      onCancel={closeDialog}
    >
      {dialog ? <DialogBody key={dialogKey(dialog)} dialog={dialog} titleId={titleId} /> : null}
    </dialog>
  )
}

function dialogKey(dialog: Dialog): string {
  const detail =
    dialog.kind === 'confirm'
      ? dialog.body
      : dialog.kind === 'prompt'
        ? `${dialog.label}:${dialog.initial}`
        : dialog.failure.message
  return `${dialog.kind}:${dialog.title}:${detail}`
}

function DialogBody({ dialog, titleId }: { dialog: Dialog; titleId: string }) {
  switch (dialog.kind) {
    case 'confirm':
      return <ConfirmBody dialog={dialog} titleId={titleId} />
    case 'prompt':
      return <PromptBody dialog={dialog} titleId={titleId} />
    case 'failure':
      return <FailureBody dialog={dialog} titleId={titleId} />
  }
}

function Frame({
  title,
  titleId,
  children,
  actions
}: {
  title: string
  titleId: string
  children: ReactNode
  actions: ReactNode
}) {
  return (
    <>
      <h2 id={titleId} className="dialog-title">
        {title}
      </h2>
      <div className="dialog-body">{children}</div>
      <div className="dialog-actions">{actions}</div>
    </>
  )
}

function ConfirmBody({
  dialog,
  titleId
}: {
  dialog: Extract<Dialog, { kind: 'confirm' }>
  titleId: string
}) {
  const [busy, setBusy] = useState(false)
  const [checked, setChecked] = useState(dialog.checkbox?.initial ?? false)
  const destructive = Boolean(dialog.destructive)

  return (
    <Frame
      title={dialog.title}
      titleId={titleId}
      actions={
        <>
          <button
            type="button"
            className="button"
            disabled={busy}
            // Safe action receives initial focus on destructive confirmations so Enter never destroys work.
            // biome-ignore lint/a11y/noAutofocus: focus safe Cancel button on destructive prompts
            autoFocus={destructive}
            onClick={closeDialog}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button"
            data-variant={destructive ? 'danger' : 'primary'}
            disabled={busy}
            // biome-ignore lint/a11y/noAutofocus: focus primary decision on non-destructive prompts
            autoFocus={!destructive}
            onClick={async () => {
              if (busy) return
              setBusy(true)
              try {
                await dialog.onConfirm(checked)
              } finally {
                setBusy(false)
                // Only close if onConfirm did not replace the dialog with a failure dialog.
                if (useStore.getState().dialog === dialog) closeDialog()
              }
            }}
          >
            {busy ? <span className="spinner" /> : null}
            {dialog.confirmLabel}
          </button>
        </>
      }
    >
      <p className="dialog-text">{dialog.body}</p>
      {dialog.checkbox ? (
        <label className="toggle dialog-check">
          <input
            type="checkbox"
            checked={checked}
            disabled={busy}
            onChange={(event) => setChecked(event.target.checked)}
          />
          <span>{dialog.checkbox.label}</span>
        </label>
      ) : null}
    </Frame>
  )
}

function PromptBody({
  dialog,
  titleId
}: {
  dialog: Extract<Dialog, { kind: 'prompt' }>
  titleId: string
}) {
  const [value, setValue] = useState(dialog.initial)
  const [busy, setBusy] = useState(false)
  const errorId = useId()
  const error = value.trim() ? (dialog.validate?.(value) ?? null) : null
  const missing = !dialog.allowEmpty && !value.trim()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (missing || error || busy) return
    setBusy(true)
    const done = await dialog.onSubmit(value.trim())
    setBusy(false)
    if (done && useStore.getState().dialog === dialog) closeDialog()
  }

  return (
    <form onSubmit={submit}>
      <Frame
        title={dialog.title}
        titleId={titleId}
        actions={
          <>
            <button type="button" className="button" disabled={busy} onClick={closeDialog}>
              Cancel
            </button>
            <button
              type="submit"
              className="button"
              data-variant="primary"
              disabled={missing || !!error || busy}
            >
              {busy ? <span className="spinner" /> : null}
              {dialog.confirmLabel}
            </button>
          </>
        }
      >
        <label className="field">
          <span className="field-label">{dialog.label}</span>
          <input
            className="input"
            value={value}
            placeholder={dialog.placeholder}
            spellCheck={false}
            // biome-ignore lint/a11y/noAutofocus: the field is the reason the dialog opened
            autoFocus
            aria-invalid={!!error}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        {error ? (
          <p id={errorId} className="field-error" role="alert">
            {error}
          </p>
        ) : (dialog.preview?.(value) ?? dialog.hint) ? (
          <p className="field-hint">{dialog.preview?.(value) ?? dialog.hint}</p>
        ) : null}
      </Frame>
    </form>
  )
}

function FailureBody({
  dialog,
  titleId
}: {
  dialog: Extract<Dialog, { kind: 'failure' }>
  titleId: string
}) {
  const { failure } = dialog
  const command = failure.command

  const openTerminal = async () => {
    if (!command) return
    closeDialog()
    const result = await operation('workspace.runInTerminal', { command })
    if (!result.ok) showFailure('Could not open a terminal', result)
  }

  return (
    <Frame
      title={dialog.title}
      titleId={titleId}
      actions={
        <>
          {failure.kind === 'auth' && command ? (
            <button type="button" className="button" data-variant="primary" onClick={openTerminal}>
              <TerminalSquare size={14} /> Run in terminal
            </button>
          ) : null}
          {failure.kind === 'rejected' ? (
            <button
              type="button"
              className="button"
              data-variant="primary"
              onClick={() => {
                closeDialog()
                void sync('pull')
              }}
            >
              Pull first
            </button>
          ) : null}
          {failure.kind === 'dirty' ? (
            <button
              type="button"
              className="button"
              onClick={() => {
                closeDialog()
                void run('stash.push', {}, { title: 'Could not stash', success: 'Changes stashed' })
              }}
            >
              Stash my changes
            </button>
          ) : null}
          {failure.kind === 'conflicts' ? (
            <button
              type="button"
              className="button"
              data-variant="primary"
              onClick={() => {
                closeDialog()
                setTab('changes')
                const first = readyRepo()?.files.find((file) => file.kind === 'conflicted')
                if (first) focusChanges({ kind: 'file', path: first.path })
              }}
            >
              Resolve conflicts
            </button>
          ) : null}
          <button type="button" className="button" onClick={closeDialog}>
            Close
          </button>
        </>
      }
    >
      <div className="failure">
        <AlertTriangle size={18} className="failure-icon" />
        <div className="failure-text">
          <p className="dialog-text">{failure.message}</p>
          {failure.kind === 'auth' ? (
            <p className="field-hint">
              Git needs your credentials, and Orca never lets plugins prompt for them. Run the
              command in a terminal once to sign in, then try again here.
            </p>
          ) : null}
        </div>
      </div>
      {failure.detail ? (
        <details className="failure-detail" open={failure.kind === 'hook'}>
          <summary>Git output</summary>
          <pre>{failure.detail}</pre>
        </details>
      ) : null}
    </Frame>
  )
}
