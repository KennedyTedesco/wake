# Contributing to Wake

You need Node.js 22 or later, pnpm, git, and Orca 1.4.291 or later.

## Run it

```sh
pnpm install
pnpm preview              # the panel in a browser, against a repository of your choice
pnpm dev                  # rebuild the panel on every change
orca plugin dev watch .   # load the folder into Orca and stream its logs
pnpm check                # lint, typecheck, tests and build
```

`pnpm preview` runs the real worker inside the Vite dev server, so the panel in the browser reads and changes a real repository. Set `WAKE_REPO` to the repository to show. Add `?tab` to the URL to see the full-size tab layout:

```sh
WAKE_REPO=~/code/my-app pnpm preview
# then open http://localhost:5199/tab.html?tab
```

## How the code is organized

| Path           | What it holds                                                                                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/worker/`  | The Node worker that Orca starts. One module per area: status, diff, commit, history, branches, sync, stash, conflicts, checkpoints, comparisons, agent turns, AI, review notes, tab. |
| `src/panel/`   | The React panel, built with Vite into `dist/panel`. `index.html` is the sidebar panel and `tab.html` is the full-size tab.                                                            |
| `src/shared/`  | The contract between the panel and the worker (`protocol.ts`, `model.ts`), and the diff parser and patch builder that both sides use.                                                 |
| `test/`        | Integration tests that run git against temporary repositories.                                                                                                                        |
| `types/`       | Orca's plugin typings. `pnpm types:sync` copies them from your Orca.                                                                                                                  |
| `docs/images/` | The icon and the screenshots for the README and the Orca plugin directory.                                                                                                            |

Orca transpiles the worker's TypeScript when it loads it, so the worker uses only Node built-ins. The panel is bundled. `dist/` is in git because Orca installs a plugin straight from its repository: run `pnpm build` before you commit a panel change. CI fails when `dist/` is out of date.

## Diff engine

- The worker asks git for diffs with `--diff-algorithm=histogram` and `--indent-heuristic`.
- A line selection travels as ordinals of the changed lines, together with a hash of the patch. The worker rebuilds the patch and refuses the commit when the file changed in between (`src/shared/diff/patch.ts`).
- The panel pairs removed and added lines by similarity (`src/panel/diff/align.ts`), marks changed words (`intraline.ts`), and finds moved code (`moved.ts`).
- Syntax colors come from Shiki in a web worker (`highlight.worker.ts`). `src/panel/diff/languages.ts` lists the grammars Wake ships. The build keeps only each module's own grammar (`shikiGrammarOnly` in `vite.config.ts`), and the worker loads the embedded languages on that list first, so Ruby does not drag in the 780 KB C++ grammar. Keep the plugin small: map a new extension to a grammar that is already on the list before you add one.

## Review notes

- The panel keeps the notes in `localStorage`, per repository (`src/panel/state/notes.ts`). Orca gives each plugin one storage, so the sidebar and the tab share the notes, and a `storage` event keeps both up to date.
- `src/panel/lib/notesFormat.ts` writes the notes in the format of Orca's own diff notes (`File:`, `Line:` or `Lines:`, `User comment:`). The code goes along as diff lines: every row between the first and the last line of the range, with its `+`, `-` or space, so removed lines inside the range reach the agent too.
- `TextDiff` marks the range a note is about on its row wrappers (`data-mark`, `data-noted`), so a range can span rows of both sides. A text selection maps to lines through the rows' `data-index`.
- The worker (`src/worker/review.ts`) lists the workspace's agents with `agents.list`. It sends the text with `terminal.sendText` as one bracketed paste, then a carriage return as a second write after a short delay, as Orca does for its own notes. An escape byte in a note becomes `␛`, so a note cannot end the paste early. Orca refuses an empty `text`, so Enter cannot go as `enter: true` alone.
- **New agent** calls `agent.launch` with the agent of the `aiAgent` setting.
- `pnpm preview` answers `agents.list`, `terminal.sendText` and `agent.launch` with stubs and logs what the worker sends.

## Checkpoints and the Review tab

- A checkpoint is a commit of the whole working tree (tracked and untracked files, never ignored ones) behind `refs/worktree/wake/checkpoints`. Its parent is `HEAD` at that time, and the ref's reflog is the list (`src/worker/checkpoints.ts`). The worker writes the tree from a copy of the index, so the index and `git status` do not change.
- Each discard and each restore saves a checkpoint first. The paths that the operation overwrites or deletes go in `include`: the checkpoint holds them whatever their size, or the operation stops.
- The worker listens to `agent.status.changed` and saves a checkpoint when an agent starts a turn (`src/worker/turns.ts`). A turn that goes on after a permission prompt does not start a new one, and two checkpoints in a row of the same tree are one.
- `compare.files` and `diff.range` compare the working tree with the start of the branch or with a checkpoint (`src/worker/compare.ts`).
- The panel keeps the Viewed marks (`src/panel/state/viewed.ts`) and the commit draft (`src/panel/state/draft.ts`) in `localStorage`, per repository, the same way as the notes.
- In the preview, `POST /__wake/emit` with `{ "event", "payload" }` fires a host event at the worker, as `orca plugin dev emit` does in Orca.

## Tests

`pnpm test` runs vitest. The worker tests create real repositories, with a bare repository as the remote, so they need `git` on your PATH. Test behavior that a person sees, such as "the commit holds only the selected lines", not the shape of internal calls.
