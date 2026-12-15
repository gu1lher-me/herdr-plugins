# Command Center

Herdr's own layout for people running many coding agents at once, with one place for what needs you: an Inbox of
blocked and finished agents, Slack asks, failed CI and review requests (GitHub or Bitbucket Cloud); your Jira issues
linked to the agents on them; a summary of each task; a Board of all work; a standup draft; and Claude Code and Codex
usage bars.

![Command Center](preview.png)

## What you see

- Herdr's `main` look and structure, unchanged except as below: a 268 px sidebar (`spaces`, `agents`), a 42 px tab
  bar, terminals as cards (8 px gap, 10 px corners, 30 px `pane` header, `accent` border on the focused one), a
  28 px status bar. All colours come from `theme()`, so every theme works, light and dark.
- **Tab bar**: at the left a two-way toggle, **Terminals | Board** (13 px icons, 24 px tall, `selected` when on),
  then the tabs (a Jira key such as `ENG-412` in `accent` after a tab's name when its branch belongs to an issue),
  then `+` and panel buttons **Inbox · Jira · Tasks · Files · Changes**. Inbox carries a count in `blocked`.
- **Side panel**, 392 px (280–900), one panel at a time:
  - **Inbox**: filter chips (All, Agents, Slack, PRs), a Slack sweep line (time swept, next, Check now), then
    sections NEEDS YOU NOW, REVIEW, NEW FOR YOU. Each row: a 50 px kind tag (AGENT `blocked`, DONE `done`, SLACK
    `working`, CI `blocked`, PR `accent`), title, age, body, and buttons. A blocked agent's body is its screen's
    question and options. At the foot, the standup: "Standup for Monday · Written 23:00 · next 11:00", Copy, Write now.
  - **Jira**: "My issues", groups by status (started first, Backlog last and shown until you fold it), rows with
    key, title, Highest/High, and either the linked space › tab with its agent status and PR checks, or **Start**.
  - **Tasks**: the shown space's tabs in git repos, then for the selected one: title, notes file and age, a red
    WAITING ON YOU box when its agent asks something, GOAL, PLAN (✓ ◐ ○), DECISIONS AND ASSUMPTIONS (tagged
    DECISION, ASSUMPTION, YOU SAID), CHANGES (files with +/−, commits, PR), NOT DONE OR RISKY; Review diff, Open notes.
- **Board** (in the centre, instead of the terminals): columns Needs you, In progress, In review, Todo, one card
  per piece of work: Jira key and space › tab, title, a status line with a dot, and buttons (Open, Fix CI, PR #,
  Start, Jira). Issues no tab works on, backlog ones too, sit in Todo. Filter chips by repo folder.
- **Sidebar foot** (above Settings): "Claude" and "Codex", each limit as three lines: name and percentage, a 5 px
  bar (`muted`, `working` from 70 %, `blocked` from 90 %), "resets on Mon 02:30" in `dim` 10.5 px. Claude adds an
  "Extra usage" bar when the plan's pay-as-you-go credits are on (`extra_usage` / `spend` in the usage endpoint's
  answer, amounts in minor units): "$12.40 of $50.00 monthly limit", `blocked` when the limit is reached; "<1%"
  for a share under one percent. No bar when they're off, absent or without a limit.
- **Status bar**: machine, branch, agent count, then "2 Slack to do", "Slack 10m ago", "Jira 5m ago", "PRs just
  now" ("GitHub" when Bitbucket is off), **Settings**, the palette hint.
- **Dialogs**: Start from issue, Hand to agent (Slack), Settings (with a daily cost estimate); the standup opens as
  a pane beside the terminals.

## How it behaves

- Agent status: `blocked` → Inbox NEEDS YOU NOW and Board Needs you (red border); `done` → Inbox REVIEW and
  Board Needs you; `working` → Board In progress with time in state; `idle` → off the Board unless its branch
  has an issue or an open PR.
- Clicking an Inbox row opens the agent, thread or PR. Slack asks: **Hand to agent** (a dialog: a new Claude in
  plan mode or a free agent in this space, optionally search Slack first, editable message; it never posts),
  **Done** (counts toward the standup), **Skip** (doesn't); FYIs: **Seen**; closed ones: **Undo**.
- Board: clicking a card selects its tab and opens Tasks beside the Board; **Open** goes to the terminal; clicking
  any tab returns to Terminals. Cards for one issue or PR on several tabs merge (the agent's tab wins).
- Jira **Start**: worktree on a branch named by settings' `jira.branchPattern` (`{key}-{slug}` by default), next to
  the repo as `<repo>-<issue key>` (a new space), or a tab, Claude (plan, auto or ask-first) or Codex or a shell, the
  whole issue as the first message, repos listed from settings' folders with one suggested, and optionally Move to
  In Progress (a Jira transition to the status named In Progress, else the first in the In Progress category). The
  dialog reads the issue's full description and comments from Jira as it opens (one `getJiraIssue`; the list holds
  only the start of each description) and takes them from the tool's own answer, not from what the model writes
  back; Start waits for that, and a failed read offers Retry or a first message that says it is incomplete.
- Standup pane: click a bullet to edit, × drops it, press on one and release on another to move it, ✦ asks
  Claude to change one bullet, the box below changes the whole draft, Undo (10 steps).
- Keys: ⌘⌥1 Terminals, ⌘⌥2 Board, ⌘⌥I Inbox, ⌘⌥J Jira, ⌘⌥T Tasks. Clicking an open panel's button hides it;
  each space remembers its panel.
- When Jira (the Atlassian connector) or Slack isn't connected, its place says "Connect Jira to see your issues"
  (steps, **Check again**, **I don't use Jira**) and scheduled runs wait. With no Bitbucket token, Bitbucket stays
  quiet and Settings says how to add one.

## Built from

- `layouts/command-center.json`: Herdr's `main` tree with `tabs` → `cc-tabs`, `agents` → `cc-agents`, `status` → `cc-status`, the `main`
  tab block wrapped in a `stack` `center` with a `board` block (`cc-board`), `panel-body` children `inbox`
  (`cc-inbox`), `jira` (`cc-jira`), `prs` (`cc-prs`), `tasks` (`cc-tasks`), `files` (`cc-files`), `changes`, and a `usage` block (`cc-usage`)
  before `sidebar-footer`. Shipped mods kept: `workspace-chrome`, `spaces`, `pane`, `changes`,
  `worktree`, `menu`, `new-menu`.
- `cc-files` is Herdr's `files` (0.1.21) with each file's modification date at the row's right (today `14:05`,
  this year `Nov 25`, older `Nov 2024`; the full date on hover), from one `stat` per listed folder (GNU `-c %Y`,
  else BSD `-f %m`; no dates when the line count doesn't match the files), and editing. A file opens in an
  editable `EditorState` unless it's cut off at 400,000 characters (a save would drop the rest), on another machine
  (`writeTextFile` writes here only) or binary; the view says why. `edit.js` (tested in `tests/files.test.mjs`) has
  the rules. Save is `writeTextFile(path, text, expected)` with `expected` the text read when the file opened, so a
  file changed since is refused; the refusal doesn't say why, so `save()` reads the file again: other text (or none)
  is a conflict (Overwrite writes over the text just seen, Recreate when it was deleted, Reload re-reads), the same
  text is another failure ("Could not save"). Dirty is `value() !== disk`, set by the editor's `change` event and
  rechecked by the 500 ms timer, because `change` didn't fire for `set_value` or `replace` in a headless check.
  ← from a dirty file asks Save / Discard / Cancel; moving to another space keeps the unsaved `EditorState` with that
  space's entry in `saved` and puts it back on return. ⌘S is `cx.bind_keys` (once, in `init`: the keymap is the app's)
  in `key_context("CcFiles")` with an `on_action`, plus an `on_key_down` fallback; `cmd` is the Windows key off macOS,
  so it's Ctrl+S there. Tab follows the file's indent (`indentOf`) and lines wrap.
- `cc-file-menu` is the right-click menu of Files, opened by `openOverlay({ mod: "cc-file-menu", kind: "popup",
  width: 220, height: 44, props: { path, dir } })` from a row, the empty tree (the folder) or the header (the open
  file): `open -R <file>` selects it in Finder, `open <folder>` opens it (`reveal.js`: `explorer /select,` on Windows,
  `xdg-open` on the folder elsewhere). It's a mod of its own because a mod can't import another mod's files (the
  check says "resolves outside the application directory") and Herdr's `menu` has fixed items. Not offered for a
  space on another machine, or under WSL.
- `cc-agents` is Herdr's `agents` (0.1.18) with a Claude Code agent's model before its time, from shared `cc.sessions`.
  `cc-status` fills that every 15 seconds without hooks (`sessions.js`, tested in `tests/`): `hc get <terminal> --json`
  gives the program in front and its pid, `~/.claude/sessions/<pid>.json` its session id and folder, and the last
  non-sub-agent reply in `~/.claude/projects/<folder, non-alphanumerics dashed>/<id>.jsonl` its model (`tail -c` 256 KB,
  then 4 MB). A new session shows no model until its first reply.
- Session restore (adapted from dobraga/herdr-mods' `dg-session-restore`): the same 15-second look keeps a snapshot
  (`data/cc-sessions/snapshot.json`: per terminal its session, folder, shell pid, boot id from
  `sysctl -n kern.bootsessionuuid`, and `where`) and publishes `cc.restore` with the stopped ones: a remembered terminal
  that's live, idle (its shell in front) and either another shell pid or another boot. The same boot and shell with
  Claude gone means you quit it: forgotten. A terminal that finished is forgotten; one not live, or a failed `hc ls`, keeps
  what's there. The Inbox's Resume all / Dismiss set `cc.restore.action` (`herdr-app do cc-status.resume` does Resume
  too); looks and actions take turns on one queue. Rules in `sessions.js` (`nextSnapshot`), tested in `tests/`.
- Answers from the Inbox (adapted from dobraga/herdr-mods' `dg-inbox` `asks.js`, Claude Code only): `cc-status` reads a
  blocked agent's screen (`hc read --lines 0`) when it blocks and when its `seq` changes, and publishes the dialog in
  `cc.asks` (`asks.js` `parseDialog`: numbered options above a live footer or cursor, the question, up to three lines of
  context without Claude Code's dotted lines and tips, its own "Type something" / "Chat about this" rows dropped,
  "(Recommended)", multi-select boxes, the several-questions tab bar). A click sets `cc.asks.answer`
  `{ address, id, option | checked, at }`; `cc-status` reads the screen again, presses `hc keys` (the option's number;
  for boxes, the ones that differ, then `right`) only if `dialogId` still matches, and calls it delivered when the
  dialog goes or the next one shows within 8 seconds; else the card says to answer in the terminal. Free text, error
  cards and other agents' dialogs aren't handled: those rows keep the snippet. Real screens in `tests/fixtures/`.
- PRs tab: `cc-status` publishes `cc.prs` `{ items, needs, at, running, error }` (`prs.js`, tested in `tests/`); each item
  has `role` (author, reviewer, watching), `yours` (your review: approved, changes, reviewed or null), `review` (the
  reviewers' decision), `draft`, `ci` and `branch`. Bitbucket can't filter a PR list by participant, so it's every open
  PR of each repo changed in the last `REPO_DAYS` days, kept when you're the author, a reviewer or a participant.
  Builds carry over while a PR's head commit stays put. A repo or host that fails keeps the last check's items. The
  panel asks for a check with `cc.prs.request`, as does `herdr-app do cc-status.prs`.
- Status bar: the PR chip is the `cc.github` PR of the shown space and branch (else of the branch, else of the space):
  `#N`, ✓/◌/✕ CI, approved or changes requested, draft; a click opens it, and Fix CI (failed only) starts Claude
  as the Inbox and Board do (`fixCiTask`, kept in step in all three). The System pill (adapted from dobraga/herdr-mods'
  `dg-status-bar` `sysstats.js`, macOS only: `system.js`, tested against real output in `tests/fixtures/mac/`) reads
  every `system.everySec` seconds into `cc.system` (percentages, bytes, rates and the last 60 readings); amber from 70%,
  red from 90%. A click (or `herdr-app do cc-status.system`) opens the card: a popup copy of `cc-status` (props
  `{ card: "system" }`) that only draws it and sets `cc.system.cardAt` every 1.5 s, so the bar reads every 2 seconds and
  adds the busiest processes, swap, cores and load while it's open. Clicks open it rather than hover: hover-leave isn't
  reliable for popups.
- `cc-tabs` is Herdr's `tabs` (copied at 0.1.15, brought up to date with 0.1.18) with the Inbox, Jira, Tasks, Files
  and Changes buttons, the Terminals | Board switch, the Inbox count and each tab's Jira issue. From 0.1.18 it has
  tab names that follow the agent's live title and one tab per wheel notch or short touchpad swipe.
- `forks.json` keeps, per copied mod, the Herdr version it was last brought up to date with and the fingerprints
  Herdr lists for that version's files in `~/.config/herdr-app/installed.json`; `scripts/check-forks.mjs` compares
  them with the installed ones (a copy never synced has `"files": null`). `NOTICE` and `LICENSE-APACHE` cover the
  Apache-2.0 parts.
- `cc-status` is the only fetcher, on a one-minute `cx.timer`: per local space's branch `gh pr view` (GitHub
  repos) or Bitbucket's REST API (`bitbucket.js`: the branch's open PR and its commit's build statuses, with a
  Keychain token), review requests from `gh search prs` and Bitbucket, `hc read` when an agent becomes blocked,
  headless `claude -p` runs for Jira (`jira.js`: stream-json, the issues parsed from the search tool's own result),
  the Slack sweep, the standup and standup edits (`--json-schema`, read-only tool lists), the Claude usage endpoint
  with Claude Code's Keychain login, and Codex's newest session log. It writes shared state (`cc.github` for PRs
  from both hosts, `cc.bitbucket`, `cc.snippets`, `cc.jira`, `cc.slack`, `cc.standup`, `cc.usage`, `cc.settings`);
  every other mod only reads, and sends changes back as `cc.*.request` / `cc.*.action` / `cc.settings.update`. It
  owns `command-center.json` and `data/cc-slack`, `data/cc-standup`.
- Dialogs and panes: `cc-start`, `cc-handoff`, `cc-settings` (overlays), `cc-standup` (`pane.split {mod}`).
- `mods/cc-tasks/cc-task.mjs` (Node): `path` for agents, `hook` (Claude Code Stop hook; starts a background Haiku
  summary into `<repo>/.agents/tasks/.summary/<key>.json`). `install.mjs --hooks` adds the CLAUDE.md rule and hook.
- Herdr commands used: `layout.select`, `layout.show/hide/resize`, `space.select`, `tab.select`, `tab.new`,
  `space.new`, `pane.split`, `pane.focus`, `agent.focus`.

## Watch out

- Herdr's `fs/promises` has no `rename`, and reads only inside HOME: write state files directly, keep them under
  the app home.
- `writeTextFile` (tried with `herdr-app check`, which runs `init()` for real) keeps a file's mode (`+x` stays),
  writes through a symlink to its target, leaves a file untouched when `expected` doesn't match, and keeps CRLF and
  Unicode as given; it does drop macOS extended attributes (the replace is atomic). `EditorState.value()` returns
  exactly what `value` was (CRLF, a missing final newline, emoji).
- A popup opened by `openOverlay` without `at` appears at the pointer: with no real click (a test driving the panel)
  it lands at a corner of the window.
- `setShared` works only inside a `cx.spawn` task (or a handler), not in a bare promise callback: it fails silently.
- Publishing shared state: spread the previous value first and the fresh fields last, or stale values win.
- Gate paid schedules on an in-memory "started" time as well as saved state, or a failed save re-runs every minute.
- The first tick must wait for saved state to load, or a reload looks like "never ran".
- `claude -p` with `--json-schema` returns the answer in `structured_output`. Ask the model for `connected: false`
  rather than parsing its error text.
- `gh search prs --review-requested=@me` includes team requests (often dozens); `user-review-requested:@me` is direct.
- `git diff --numstat` skips untracked files; list them with `git ls-files --others --exclude-standard`.
- Claude Code's `~/.claude/mcp-needs-auth-cache.json` lists connectors needing sign-in; it's a hint, not an API.
  Match the connector's name at the end of a key: "Atlassian" must not match a separate "Atlassian MCP".
- The Atlassian connector answers `getJiraIssue` and `searchJiraIssuesUsingJql` as `{ issues: { nodes: [...] } }`,
  with markdown descriptions and comments in `fields.comment.comments`; links it shows as cards come wrapped in
  `<custom data-type="smartlink">url</custom>`. Status categories are `new`, `indeterminate`, `done`; priority
  names vary by site ("3. Medium"). Jira Cloud's JQL has no `updatedBy()`.
- `security add-generic-password … -w` prompts cut input at 128 characters; Atlassian API tokens are longer. Store
  them through `security -i` instead. Bitbucket API calls take Basic auth with the Atlassian email and the token.
- Bitbucket has no workspace-wide PR search for reviewers (`/workspaces/{ws}/pullrequests/{user}` is a 404): ask
  each repo with `q=reviewers.uuid="…" AND state="OPEN"`.
- Match issue keys in branch names as whole tokens: `includes("eng-41")` also matches `eng-412-…`.
- macOS only as built: Keychain (`security`), `pbcopy`, `open`.

## Done when

- `node install.mjs` prints `ok` for all fifteen `cc-*` mods and `node --test tests/` passes and `herdr-app status` shows no errors.
- `node scripts/preview.mjs` saves `preview.png` and `docs/board.png` showing the Inbox with five items and the
  Board with six cards, Tasks showing ENG-412's goal, plan, decisions, three changed files and two commits.
- ⌘⌥2 shows the Board and ⌘⌥1 the terminals; ⌘⌥I/J/T switch the panel.
- In Files, a file opens editable; typing shows a dot, Revert and Save in the header, ⌘S saves it, and changing the
  file from a terminal first makes Save offer Overwrite, Reload or Keep editing instead of overwriting. Right-click on
  a row, the empty tree or the header shows Open in Finder, which selects the file (or opens the folder) in Finder.
- With the connectors signed in, the Jira panel lists your issues and a Check now in the Inbox fills the Slack
  section; with them signed out, both show their Connect message.
- With a Bitbucket token, Settings → Bitbucket says "Signed in as …", and a tab on a branch with an open Bitbucket
  PR gets its build state on the Board.
- Settings → Save changes `~/.config/herdr-app/command-center.json`, and the status bar follows within a minute.
