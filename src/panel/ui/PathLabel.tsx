import type { FileChangeKind } from '../../shared/model'
import { splitPath } from '../lib/format'

/** File name first, its folder after it in muted text: the name stays readable when space runs out. */
export function PathLabel({
  path,
  oldPath,
  kind
}: {
  path: string
  oldPath?: string | undefined
  kind?: FileChangeKind | undefined
}) {
  const { dir, name } = splitPath(path)
  const oldLabel = oldPath
    ? splitPath(oldPath).dir === dir
      ? splitPath(oldPath).name
      : oldPath
    : null
  return (
    <span className="path-label">
      <span className="path-name" data-kind={kind}>
        {name}
      </span>
      {oldLabel ? (
        <span className="path-dir">← {oldLabel}</span>
      ) : dir ? (
        <span className="path-dir">{dir.slice(0, -1)}</span>
      ) : null}
    </span>
  )
}
