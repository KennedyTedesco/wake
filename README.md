<p align="center"><img src="docs/images/icon.png" width="96" height="96" alt="Wake icon"></p>

<h1 align="center">Wake</h1>

<p align="center">The Git panel for <a href="https://orca.dev">Orca</a>, made for work with coding agents.</p>

<p align="center"><a href="https://github.com/KennedyTedesco/wake/actions/workflows/ci.yml"><img src="https://github.com/KennedyTedesco/wake/actions/workflows/ci.yml/badge.svg" alt="CI"></a></p>

When coding agents edit dozens of files in your workspace, you still need to read the diff, push back on mistakes, and commit clean chunks. Wake puts that workflow inside Orca: review what each agent turn changed, send line-pinned notes back to your agent, commit exact lines, and inspect history without switching apps.

![Wake open in an Orca tab beside terminal tabs, showing the file tree, a partly included file, the diff with a checkbox on each hunk, and the commit box](docs/images/changes.webp)

## What Wake does

- **[Commit exact lines](#commit-exact-lines).** Pick files, hunks or single lines. Every discard has an undo.
- **[Review an agent turn](#review-a-branch-or-an-agent-turn).** Wake saves a checkpoint when an agent starts to work. You see what the turn changed, and you can put files back.
- **[Send review notes to your agent](#send-review-notes-to-your-agent).** Comment on lines as in a pull request, then send all notes as one prompt.
- **[Read a commit like a pull request](#read-a-commit-like-a-pull-request).** Every changed file is on one page.
- **[Rich diffs](#diffs).** Side by side or unified, with changed words, moved code, images and conflicts.
- **[Branches and sync](#branches-pull-requests-and-sync).** Switch, create, merge, fetch, pull and push in one place.
- **[Command palette](#command-palette).** Press `⌘K` and type what you want to do.

## Install

Wake requires Orca 1.4.291 or later.

Install from the [Orca plugin directory](https://orca.dev/plugins/kennedytedesco.wake?catalog=community), or run this command in a terminal:

```sh
orca plugin install KennedyTedesco/wake
```

To install from Git directly inside Orca:

1. Open **Settings > Plugins**, select **Add plugin**, then select **From a Git URL...**.
2. Paste `https://github.com/KennedyTedesco/wake` and select **Install**.
3. Approve Wake's permissions. Wake runs `git` locally in your workspaces, so it asks for full access.

## Open Wake

Wake adds the current branch to Orca's status bar at the bottom right. Click the branch or press `⌘⇧G` to open Wake as a full-size tab beside your terminals.

<p align="center"><img src="docs/images/open-wake.webp" width="640" alt="Orca status bar highlighting the branch button that opens Wake with Command Shift G"></p>

| View          | How to open                                                                     |
| ------------- | ------------------------------------------------------------------------------- |
| Full-size tab | Click the branch in the status bar, press `⌘⇧G`, or run **Wake: Open in a tab** |
| Right sidebar | Press `⌘⌥G` or run **Wake: Show in the sidebar**                                |

Press `Esc` in the tab to return to your terminal. On Windows and Linux, use `Ctrl` in place of `⌘` and `Alt` in place of `⌥`.

Because Orca opens editor tabs for files, Wake writes a tiny ignored file named `Wake` in the workspace root. You can delete it at any time. It also lets you open Wake from the tab bar's **+** menu by typing `Wake`.

## Commit exact lines

Changed files appear in a filterable folder tree (or flat list) with a checkbox on every file and folder.

- Click a line number in the diff to include or exclude that line. Drag or `Shift+click` to toggle a range, or use the checkbox in a hunk header for the whole hunk.
- A partly included file shows how many changed lines go into the commit (such as `10/11`). Excluded lines stay in your working tree for the next commit.
- Discard changes in a single hunk, a file, a folder, all excluded files, or the entire working tree. Wake saves a checkpoint first, so every discard has an **Undo**. A discard of more than one file asks you to confirm.
- Use **Write with AI** in the commit box to draft a commit message from the lines you kept. Wake runs the coding agent CLI you already have installed (Claude Code, Codex, Gemini CLI, or OpenCode).
- Click **Undo** above the commit box to move the latest unpushed commit back into your working tree.
- Stash all changes or pick **Stash with message...** from the changes menu.
- The message you write stays when Orca closes the panel, and the sidebar and the tab show the same draft.

## Review a branch or an agent turn

The **Review** tab compares your working tree with an earlier state, on one page, like a pull request.

- **Start of this branch** shows every change on the branch, committed or not.
- A **checkpoint** is a copy of the working tree. Wake saves one when an agent starts a turn, before each discard and before each restore. You can also save one yourself.
- Select the checkpoint of an agent turn to see only what the agent changed after it.
- Mark a file as **Viewed** to track your progress. The mark goes away when the file changes again.
- Restore one file, or the whole working tree, to a checkpoint. Wake saves the current state first, so you can undo the restore.

Checkpoints stay in the repository's own Git data, behind the ref `refs/worktree/wake/checkpoints`. They do not change your index, your branches or your stashes, and a normal push does not send them.

![The Review tab with three checkpoints of agent turns, and the files that changed after the selected one, with a Viewed mark and a Restore button](docs/images/review.webp)

## Send review notes to your agent

Comment on an agent's changes the way you review a pull request. Select lines of code and click **Add a note**, hover a line and drag the **+** button down the gutter, or click the note button in the file header to note the whole file. Notes work on uncommitted changes, comparisons in **Review**, stashes, and commits in history.

Notes are saved per repository and collected in the notes drawer, which opens from the button next to the tabs. Click any note in the drawer to jump back to its exact file and line.

When you finish reviewing, choose a running agent in the workspace and click **Send**. Wake formats every note into one prompt with the file path, line numbers, diff excerpt (`+` and `-` lines), and your comment. Turn off **Submit at once** to paste the prompt without pressing Enter, start a **New agent**, or copy the formatted notes to your clipboard.

![Review notes in Wake showing an inline note on line 17 and the notes drawer with two notes and the running agents](docs/images/notes.webp)

## Read a commit like a pull request

Select a commit in **History** to read every changed file on one scrolling page. The file tree on the left tracks your scroll position and filters by path. Large commits stay responsive because each file diff loads as you scroll near it.

Branch and tag badges appear directly on commits, and you can toggle whitespace changes across the whole commit from the bar above the diffs. To give diffs more room, fold the commit sidebar into a narrow icon rail with `⌘\` or hide the file tree. Wake remembers both choices.

![History view showing commits with authors, branch and tag badges, a changed-files tree, and the diff of the selected commit](docs/images/history.webp)

## Diffs

- Unified or side-by-side layouts with syntax highlighting for over 40 languages.
- Changed words stand out inside edited lines, and paired edits align across additions.
- Moved blocks show in purple at both ends with a jump link between them, even when re-indented.
- Expand hidden context lines, show the full file, wrap long lines, or hide whitespace changes.
- Compare changed images side by side, with a draggable swipe handle, or as an onion skin, with image dimensions and file sizes.
- Inspect merge conflicts with jump controls and resolve them by keeping ours, keeping theirs, opening the file, or marking resolved.

![Side-by-side diff with word-level highlights, an inline review note, and the lines that go into the commit marked in blue](docs/images/side-by-side.webp)

## Branches, pull requests, and sync

The branch menu switches, creates, renames, merges, and deletes branches. Each branch row exposes an actions button (**...**) alongside right-click, and deleting a branch includes an optional checkbox to delete the remote branch too.

The sync button fetches, pulls, pushes, publishes a new branch, or republishes a branch whose upstream was deleted, and it shows the ahead and behind counts. When you have the [GitHub CLI](https://cli.github.com) (`gh`) signed in and the current branch has an open pull request, Wake shows a PR pill right beside the branch name with check status, and a full PR card on the clean working tree screen.

![Branch menu under the current branch with a filter input, the default branch, other branches and remote branches](docs/images/branches.webp)

## Command palette

Press `⌘K` to run any Wake command by name: commit, switch branch, fetch, pull, push, stash, save a checkpoint, review the last agent turn, change the diff layout, and more. Type a file name to open a changed file. A command that cannot run now stays in the list and says why.

![The command palette over the diff, with commands in groups and their keyboard shortcuts](docs/images/palette.webp)

## Light and dark themes

Wake follows your active Orca theme with separate light and dark color palettes.

![Wake in a light theme showing the folder tree, an inline review note, the diff and the commit box](docs/images/light.webp)

## Keyboard shortcuts

| Shortcut           | Action                                                                  |
| ------------------ | ----------------------------------------------------------------------- |
| `⌘⇧G`              | Open Wake in a full-size tab                                            |
| `⌘⌥G`              | Show Wake in Orca's right sidebar                                       |
| `⌘K`               | Open the command palette                                                |
| `⌘1` / `⌘2` / `⌘3` | Switch between **Changes**, **Review** and **History**                  |
| `⌘B`               | Open or close the branch menu                                           |
| `⌘\`               | Fold or expand the left sidebar                                         |
| `⌘⇧N`              | Open or close the review notes drawer                                   |
| `/`                | Focus the file or commit filter                                         |
| `n` / `p`          | Jump to the next or previous change in the diff                         |
| `⌘⏎`               | Commit from the message box, or save a review note                      |
| `Delete` / `⌫`     | Discard changes in the focused file (with an **Undo**)                  |
| `Esc`              | Close menus, cancel a note, close the drawer, or return to the terminal |

## Settings

Open **Settings > Plugins > Wake** in Orca.

| Setting                                       | What it does                                                                                                                                    |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Fetch automatically every (minutes)           | Keeps ahead and behind counts current in the background. Set `0` to turn it off.                                                                |
| Save a checkpoint when an agent starts a turn | The **Review** tab then shows what each turn changed, and can put files back. On by default.                                                    |
| Coding agent                                  | Picks the CLI used to draft commit messages and start a **New agent** from review notes. **Automatic** uses the first installed agent it finds. |
| Model for commit messages                     | Passes `--model` to the agent (such as `haiku` or `gpt-5-mini`). Leave empty for the agent's default.                                           |
| Commit message instructions                   | Adds extra rules for drafted messages, such as "Use Conventional Commits" or "Write in Portuguese".                                             |

## Good to know

- Wake supports local workspaces on your computer. Remote SSH workspaces are not supported yet.
- Plugins cannot open interactive password prompts. When a push or pull needs credentials, Wake offers to run the command in an Orca terminal.
- Wake collects no telemetry and sends no network requests of its own. Only `git` talks to your remotes, `gh` checks for an open pull request on GitHub remotes when installed, and **Write with AI** sends your selected diff lines to the local coding agent CLI you chose.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) to run Wake from source.

## License

MIT. See [LICENSE](LICENSE).
