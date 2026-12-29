const BLOCKS = 5

/** Added and removed line counts. With `blocks`, five squares show how the two compare. */
export function DiffStat({
  additions,
  deletions,
  blocks = false
}: {
  additions: number
  deletions: number
  blocks?: boolean
}) {
  const total = additions + deletions
  if (total === 0) return null
  const colored = Math.min(BLOCKS, total)
  const added =
    deletions === 0
      ? colored
      : Math.min(
          colored - 1,
          Math.max(additions > 0 ? 1 : 0, Math.round((additions / total) * colored))
        )
  return (
    <span className="diff-stats">
      {additions > 0 ? <span className="stat-add">+{additions}</span> : null}
      {deletions > 0 ? <span className="stat-del">−{deletions}</span> : null}
      {blocks ? (
        <span className="stat-blocks" aria-hidden>
          {Array.from({ length: BLOCKS }, (_, index) => (
            <i
              // biome-ignore lint/suspicious/noArrayIndexKey: five fixed squares
              key={index}
              data-kind={index < added ? 'add' : index < colored ? 'del' : undefined}
            />
          ))}
        </span>
      ) : null}
    </span>
  )
}
