# Command Center for Herdr

A [Herdr](https://herdr.dev) app layout for running many coding agents at once, built on Herdr's own `main`: the same
spaces and agents sidebar, plus an **Inbox** of what needs you (blocked or finished agents, Slack asks, failed CI,
review requests), your **Jira** issues linked to the agents working on them, the open **PRs** you wrote, review or
watch, a **Tasks** summary per issue, a
**Board** of all work, a **standup** draft, and Claude Code and Codex **usage** bars. Pull requests and builds come
from **GitHub** or **Bitbucket Cloud**, whichever hosts the repo.

This is a fork of [digitaltracer/herdr-plugins](https://github.com/digitaltracer/herdr-plugins), which uses Linear and
GitHub only.

![Command Center: terminals with the Inbox](preview.png)

![The Board, with the Tasks panel](docs/board.png)

Needs macOS (the Keychain, `pbcopy`), the Herdr app, Node and Claude Code; `gh` signed in for GitHub repos and a
Bitbucket API token (below) for Bitbucket ones. Jira Cloud is read with a Jira API token (below, free) or, without
one, through the claude.ai Atlassian connector; Slack through the claude.ai Slack connector. Connect those in
claude.ai if you want them.

Both screenshots are made by `node scripts/preview.mjs` from made-up data (`scripts/preview/demo.json`) in a
separate Herdr window with its own home folder and herdr-core, so it never touches your spaces or logins.

## Install

```sh
node install.mjs            # copy layouts/ and mods/cc-* into ~/.config/herdr-app, then check each mod
node install.mjs --switch   # and switch the window to it (⌘⇧L cycles back)
node install.mjs --hooks    # also set up task notes (see below)
node install.mjs --uninstall
```

Edit here, then run `node install.mjs` again: Herdr reloads the mods in place. The installer only replaces folders
it installed itself (marked `.cc-managed`), and binds ⌘⌥1 and ⌘⌥2 (Terminals, Board) and ⌘⌥I, ⌘⌥J, ⌘⌥T (Inbox,
Jira, Tasks) in `keys.json`, leaving any key you already use. Over an install of the Linear version it removes
`cc-linear` and its ⌘⌥L binding.

`cc-agents`, `cc-files` and `cc-tabs` are copies of Herdr's own `agents`, `files` and `tabs` mods. `forks.json` records which Herdr version
each was last brought up to date with, and `node scripts/check-forks.mjs` (also run at the end of every install) says
which ones Herdr has changed since. After merging Herdr's changes into a copy, run
`node scripts/check-forks.mjs --sync <mod>`.

### API tokens (Bitbucket, Jira)

Two Atlassian API tokens, each made at id.atlassian.com → Security → API tokens → **Create API token with scopes**
(a token with scopes works for the one app it's made for):

| Keychain item | App | Scopes | For |
|---|---|---|---|
| `herdr-bitbucket` | Bitbucket | `read:user:bitbucket`, `read:repository:bitbucket`, `read:pullrequest:bitbucket`, `read:pipeline:bitbucket` | PRs and builds of repos on bitbucket.org |
| `herdr-jira` | Jira | `read:jira-work`, `write:jira-work` (only for Move to In Progress), `read:jira-user` | Jira for free, instead of Claude runs through the connector |

Copy each and store it in the Keychain, your Atlassian email as the account:

```sh
printf 'add-generic-password -U -s herdr-jira -a you@example.com -w %s\n' "$(pbpaste)" | security -i; pbcopy < /dev/null
```

Not `security add-generic-password … -w` with a prompt: macOS cuts what you type there at 128 characters, and
these tokens are longer. This way the token stays out of your shell history too.

Tokens are read from the Keychain when used, sent only to `api.bitbucket.org` or `api.atlassian.com` (tokens with
scopes only work there; the plugin gets your site's cloud id from its public `/_edge/tenant_info`), and never
written anywhere. Settings shows whether each is in use.

## Settings

`~/.config/herdr-app/command-center.json`, edited from **Settings** in the status bar or by hand (read again each
minute). The installer writes it only when it's missing. New installs start with the paid Claude runs off:

| | Default | Cost |
|---|---|---|
| GitHub | on, every 3 min, review requests asked of you | free (`gh`) |
| Bitbucket | on (quiet until there's a token), with GitHub's interval | free (REST API) |
| PRs tab | on, every 10 min, through GitHub and Bitbucket (whichever is on) | free |
| Jira | on, every 15 min (5 is fine with a token), 07–22; your unresolved issues | free with a Jira token; else a Haiku run, under 1¢ |
| Slack sweep | **off**; when on, hourly, 09–19, Sonnet | 30–45¢ a run on Sonnet |
| Standup draft | **off**; when on, 23:00 on weekdays, Sonnet | about 25¢ a run |
| Repo folders | the folders of the repos open in Herdr | |
| Usage bars | Claude Code (with its extra-usage credits when your plan has them on) and Codex | free |

Jira also has **Site** (your `*.atlassian.net`; found and saved by the first check when empty), **JQL** (which issues
to list; empty is `assignee = currentUser() AND statusCategory != Done`) and **Branch name** for Start from issue:
`{key}` (`eng-412`), `{KEY}` (`ENG-412`) and `{slug}` (the title), `{key}-{slug}` by default, or a team convention
such as `feature/jd/{key}-{slug}`.

The dialog shows what a day costs at the settings you pick. When the Atlassian or Slack connector isn't signed in,
its panel says how to connect it (with **Check again** and **I don't use …**) and the scheduled runs wait instead of
paying to fail; a free check of Claude Code's own "needs sign-in" list catches most of these first.

## What's in it

| Mod | Where | What it does |
|---|---|---|
| `cc-tabs` | tab bar | Herdr's tab bar, with a Terminals | Board toggle (⌘⌥1, ⌘⌥2) and Inbox · Jira · PRs · Tasks · Files · Changes buttons (⌘⌥I, ⌘⌥J, ⌘⌥T), the Inbox count, the count of reviews waiting on you and each tab's Jira issue |
| `cc-board` | center (stack with the terminals) | One card per piece of work (agent, Jira issue and PR joined by branch) in Needs you, In progress, In review and Todo (backlog issues too); filters by the Start dialog's folders; click selects the tab and shows Tasks, Open goes to the terminal, plus Fix CI, PR, Start and Jira |
| `cc-inbox` | side panel | Claude sessions a reboot or a herdr-core restart stopped (Resume all types `claude --resume` into each restored shell), blocked agents with their prompt (a Claude Code permission prompt or question gets a button per option, or its boxes and Next, pressed only if that dialog is still on screen), finished agents, Slack asks, failed CI on your branches' PRs (Fix CI starts Claude on it), PRs that request your review; the standup draft at its foot |
| `cc-jira` | side panel | Your open Jira issues by status, backlog included, each linked to the space and tab on its branch, with agent status and PR checks; Start on unlinked ones |
| `cc-prs` | side panel | Open and draft PRs you're on, in Mine, Reviewing (the ones waiting on your review first, with "Review") and Watching (Bitbucket: you've commented or approved; GitHub: you've commented, or are mentioned or assigned): repo, number, author, target branch, checks, the review state from your side, and the space and tab on its branch (a click goes there); a click on the PR opens it |
| `cc-start` | dialog | Start from issue: a new worktree on a branch named by your pattern, next to the repo as `<repo>-<issue key>` (or a tab), Claude in plan, auto or ask-first mode, the whole issue as its first message (description and comments, read from Jira as the dialog opens: a few seconds and under a cent), and optionally move the issue to In Progress |
| `cc-tasks` | side panel | For each tab of the shown space: goal, plan, decisions, assumptions, what's not done (from `.agents/tasks/`), plus changed files, commits and PR checks from git; a red box when the agent is waiting on you |
| `cc-agents` | sidebar | Herdr's Agents list, plus each Claude Code agent's model ("Opus 5.5", the full id on hover), as of its last reply |
| `cc-files` | side panel | Herdr's Files browser, plus each file's modification date (time today, else day and month, or month and year; the full date on hover), and editing: a file opens as an editor, with Save (⌘S, Ctrl+S elsewhere) and Revert when it has changes, and the save refuses to overwrite a file an agent changed meanwhile (Overwrite, Reload or Keep editing). Cut-off previews and files on other machines stay read-only |
| `cc-file-menu` | popup | The right-click menu of Files (on a row, the empty tree or the header): Open in Finder (Show in Explorer, Show in file manager) |
| `cc-handoff` | dialog | Hand a Slack ask to an agent: a new one (plan mode) or a free one in this space, optionally searching Slack first; the message is editable |
| `cc-standup` | pane | The standup draft as bullets: click to edit, × to drop, press-and-release on another bullet to move it there, ✦ or the box below to have Claude change one bullet or the whole draft; Undo (10 steps), Write now, Copy. Opened from the Inbox footer |
| `cc-usage` | sidebar foot | Claude Code and Codex plan usage: a bar per limit window with its reset time, and Claude's extra-usage credits (spent of the monthly limit) when on; amber from 70%, red from 90% or a reached limit; click to refresh |
| `cc-settings` | dialog | The settings above, with a daily cost estimate and the Bitbucket sign-in state |
| `cc-status` | status bar | Status bar (the shown branch's PR with its CI and review, and Fix CI when it failed; CPU, memory, disk and network, a click for their history and the busiest processes), and the only fetcher: writes `cc.github` (PRs from both hosts), `cc.prs` (the PRs tab), `cc.bitbucket`, `cc.snippets`, `cc.asks`, `cc.sessions`, `cc.restore`, `cc.jira` and `cc.slack` to shared state, and presses the keys of an answer clicked in the Inbox |

What it runs: `git rev-parse` and `git remote get-url origin` once per folder; for each local space's feature branch
every 3 minutes, `gh pr view` on GitHub repos or two Bitbucket API calls (the branch's open PR, its commit's build
statuses) on Bitbucket ones; review requests every 5 minutes (`gh search prs user-review-requested:@me`, and on
Bitbucket the open PRs listing you as a reviewer in each Bitbucket repo open in Herdr or under the repo folders, since
Bitbucket has no workspace-wide search); for the PRs tab every 10 minutes, on GitHub four `gh search prs` (`--author`,
`user-review-requested:`, `--reviewed-by` and `--involves`, all `@me`) and a `gh pr view` per PR found, and on Bitbucket
the repos changed in the last 60 days in the workspaces of the repos under the repo folders, then each one's open PRs
(about one call per repo: 50 repos is about 50 calls and 5 seconds) and a build-status call per PR of yours whose head
commit moved; `hc read` when an agent becomes blocked and when its screen changes while blocked; and every 15 seconds, for each
local Claude Code terminal (and each one it remembers), `hc get`, its `~/.claude/sessions/<pid>.json` and `tail -c` of its
transcript (for the model). For the System pill, every 5 seconds (2 while its card is open; Settings changes it or turns it
off): `top -l 2 -n 0 -s 1`, `vm_stat`, `sysctl -n hw.memsize`, `df -k` and `netstat -ib`, plus `ps`, swap, core count and
`uptime` while the card is open. Remote spaces and
`main`/`master` branches are skipped. Click the PRs time in the status bar to check now. A failed check keeps the
last results and shows its error there.

Jira, with a Jira token (`mods/cc-status/jira-api.js`): Jira Cloud's REST API on the schedule in settings, or when
you click refresh; Start from issue's full issue (asked of cc-status through shared state), Move to In Progress
(a transition to the status named In Progress, else the first in that category) and the standup's Jira facts too.
Descriptions and comments arrive as Atlassian Document Format and are turned into Markdown (`adf.js`). A token
that fails shows its error instead of falling back to paid runs.

Jira without a token goes through the claude.ai Atlassian connector: a headless `claude -p` (read-only tools, $0.50
cap). The model only calls Jira's search; the issues are read from that
tool's own answer in the run's output, not from what the model writes, so text inside an issue can't change the
list. Moving an issue to In Progress is a second run with Jira's transition tools, only when you tick it in Start
from issue; whether it moved is read from Jira's answer too. The runs work in `~/.config/herdr-app/data/cc-claude`
and keep no session. The connector's name is one constant, `JIRA_CONNECTOR` in `mods/cc-status/jira.js` (and the
tool name in `cc-start`), in case reconnecting it renames its tools.

Slack: a headless sweep of your DMs and @-mentions since the last sweep, on the schedule in settings, or Check now
in the Inbox. Read-only Slack tools only; it never posts. It also marks earlier
asks resolved once you've replied. Done means handled; Skip means set aside; FYIs get Seen. State is
`~/.config/herdr-app/data/cc-slack/state.json`; Done, Skip, Seen, Undo and Clear in
the Inbox go through cc-status, which owns that file. Urgent or dated new asks become toasts. Hand to agent opens
Claude in plan mode in the shown space to research the answer across Slack, Jira and the code, and draft a reply.

Fix CI opens Claude in the PR's repo with the failing checks and their links, asks it to find the cause, fix it on
the branch and run the tests, and not to push. Build logs behind a login (Bitbucket Pipelines) it asks you to paste.

Standup: the Inbox footer holds a draft answer to "What did you accomplish?" for the previous working day (Friday on
Monday), or for today from 18:00. Your commits in every repo under the Start dialog's folders, your PRs (`gh`, and
Bitbucket's API for Bitbucket repos), the day's task summaries and the Slack asks you closed (marked Done, or replied
to; never skipped ones, kept two weeks even after Clear) are gathered locally; one Sonnet run (about $0.25) adds Jira
(your issues updated that day and the ones whose status you changed, with their comments) and your own Slack
messages and writes it (with a Jira token, the Jira part is read beforehand and given to the run as facts). It runs at the times in settings (before the "new day from" hour it writes the previous
working day, after it today), catches up a missed time within 12 hours if Herdr was closed or asleep, and runs on
demand from Write now in the Inbox footer or `herdr-app do cc-status.standup`. Once you edit a day's draft, the
schedule leaves it alone; Write now still replaces it (Undo brings yours back). Asking Claude to change it is one
Sonnet run with no tools, a few cents.

Usage: Claude Code's numbers come from the usage endpoint `/usage` uses, with Claude Code's login read from the macOS
Keychain (read only, never refreshed or stored), every 3 minutes, backing off to 15 after failures. When your plan has
extra usage on (pay-as-you-go credits after its limits), a third bar shows what's spent of the monthly limit, red
once it's reached; Settings → Usage bars → Extra usage hides it. Without extra usage nothing changes. Only the two
amounts, the currency and the limit-reached flag are kept, in Herdr's local shared state. Codex's come from
the newest session log under `~/.codex/sessions`, so they update when Codex runs.

Branches link to issues by key: a branch is an issue's when the key appears in it as a whole token
(`feature/jd/eng-412-…` and `ENG-412` are ENG-412's; `eng-4120` isn't), in any case.

## Resuming Claude after a restart

Herdr keeps your terminals across a reboot or a restart of herdr-core, but each comes back as a plain shell: the Claude
Code that ran there is gone. `cc-status` remembers which session each Claude terminal ran, and in which shell
(`~/.config/herdr-app/data/cc-sessions/snapshot.json`, with the Mac's boot id). When a remembered terminal is back as a
new, idle shell, the Inbox shows a RESTART item with its tabs: **Resume all** types
`cd '<folder>' && claude --resume <session>` into each one that is still an idle shell and still has its conversation
file; **Dismiss** forgets them. Quitting Claude yourself never counts. Check a resumed session's permission mode: it
may come back in your default mode rather than the plan or auto mode it had.

## Task notes

`mods/cc-tasks/cc-task.mjs` decides where a task's notes live: `<repo>/.agents/tasks/<ISSUE>.md` when the branch belongs
to a Jira issue, else `<repo>/.agents/tasks/<space>.md` with a `## <tab>` section. It adds `.agents/tasks/` to the
repo's `.git/info/exclude`. `node install.mjs --hooks` sets up the two pieces that use it (backing up both files
first; adding twice changes nothing; `--uninstall` takes them out):

- `~/.claude/CLAUDE.md`: agents in Herdr terminals run `cc-task.mjs path` and keep that file current.
- `~/.claude/settings.json` Stop hook `cc-task.mjs hook`: after a turn that edited files, in a Herdr terminal only,
  starts a background Haiku run (about 1–2¢) that rewrites `.agents/tasks/.summary/<key>.json`. It returns at once.


## Credits

Forked from [digitaltracer/herdr-plugins](https://github.com/digitaltracer/herdr-plugins). Ideas and approaches from
[Bettr](https://github.com/dissimulate/bettr) (usage bars read from Claude Code's usage endpoint and Codex's session
logs, and the separate-window preview script) and from slack-panel in
[sachin-philip/wizardry](https://github.com/sachin-philip/wizardry) (a headless Claude sweep for Slack asks and a
standup draft).

## Licence

MIT, see [LICENSE](LICENSE). The parts copied from Herdr (`cc-agents`, `cc-files`, `cc-tabs` and the layout) stay under
Herdr's Apache License 2.0 ([LICENSE-APACHE](LICENSE-APACHE)); [NOTICE](NOTICE) says what changed in each.
