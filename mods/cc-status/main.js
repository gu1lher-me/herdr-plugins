// Status bar, and the layout's only fetcher: other cc-* mods read what it writes to shared state.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, agents, panes, theme, run, exec, hc, keys, window, shared, setShared, home, appHome, notify, nextCommand, layout, openOverlay, knownAgents, props } from "herdr";
import { SLACK_TIMEOUT, SLACK_TOOLS, SLACK_SCHEMA, slackPrompt, loadState, saveState, merge, apply, publish } from "./slack.js";
import { STANDUP_TIMEOUT, STANDUP_TOOLS, STANDUP_SCHEMA, ASK_SCHEMA, windowFor, gatherLocal, standupPrompt, standupSlot,
  toBullets, toText, remember, applyEdit, askPrompt, applyAsk } from "./standup.js";
import * as fs from "fs/promises";
import { USAGE_EVERY, claudeUsage, codexUsage, backoff } from "./usage.js";
import { withDefaults, patch, loadSettings, saveSettings, inHours } from "./settings.js";
import { JIRA_CONNECTOR, JIRA_TIMEOUT, JIRA_READ, JIRA_WRITE, searchPrompt, movePrompt, readSearch, readMove } from "./jira.js";
import { jiraApiClient } from "./jira-api.js";
import { bitbucketClient, bitbucketRemote } from "./bitbucket.js";
import { localRepos, standupJql } from "./standup.js";
import { isClaude, parseSession, projectDir, lastModel, modelLabel, candidates, nextSnapshot, canSend, resumeLine } from "./sessions.js";
import { parseDialog, dialogId, answerPlan } from "./asks.js";
import { readStats, readDetail, pushHistory, fmtRate, fmtBytes, HISTORY } from "./system.js";
import { REPO_DAYS, bitbucketItem, githubItems, githubYours, carryBuilds, sortItems, needsYou, eachLimit } from "./prs.js";

// Claude Code lists connectors that need a sign-in here: a free way to know Jira or Slack isn't connected
// before paying for a run that would find out. Not an official interface, so it's only a hint.
// The name must end the key, so "Atlassian" doesn't match a separate, unconnected "claude.ai Atlassian MCP".
async function needsAuth(name) {
  const end = new RegExp(`(^|[\\s_])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
  try { return Object.keys(JSON.parse(await fs.readFile(`${home()}/.claude/mcp-needs-auth-cache.json`, "utf8"))).some((k) => end.test(k)); }
  catch { return false; }
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) { const f = find(child, id); if (f) return f; }
  return null;
}

const REVIEWS_EVERY = 5 * 60_000;
const DEFAULT_BRANCHES = new Set(["main", "master", "develop", "trunk"]);
const FAILED = new Set(["FAILURE", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "ERROR", "STARTUP_FAILURE"]);

function ago(ms) {
  const m = Math.floor((Date.now() - ms) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ago`;
}

const firstLine = (e) => String(e?.message ?? e).split("\n")[0];

function ciState(rollup) {
  if (!rollup?.length) return { ci: "none", failed: [] };
  const failed = [];
  let pending = false;
  for (const c of rollup) {
    const result = (c.conclusion || c.state || "").toUpperCase();
    if (FAILED.has(result)) failed.push({ name: c.name || c.context || "check", url: c.detailsUrl || c.targetUrl || null });
    else if ((c.__typename === "CheckRun" && (c.status || "").toUpperCase() !== "COMPLETED") || result === "PENDING" || result === "EXPECTED") pending = true;
  }
  return { ci: failed.length ? "fail" : pending ? "pending" : "pass", failed };
}

// The last meaningful lines of a blocked agent's screen: usually its question or permission prompt.
function snippet(text) {
  const lines = (text ?? "").split("\n")
    .map((l) => l.replace(/[│─╭╮╰╯┌┐└┘├┤┬┴┼═║▔▁▏▕]/g, " ").replace(/\s+/g, " ").trim())
    .filter((l) => /[\p{L}\p{N}]/u.test(l));
  // A question then its options (a permission or choice prompt): start at the question, so it's what you read first.
  const asked = lines.slice(-8).findLastIndex((l) => l.endsWith("?"));
  return (asked >= 0 ? lines.slice(-8).slice(asked) : lines.slice(-4)).join(" · ").slice(0, 240);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Fix CI's first message: plain words rather than a /fix-ci command, so it works with no such command installed
// and for GitHub and Bitbucket alike. Keep in step with cc-inbox and cc-board.
const fixCiTask = (p) => {
  const checks = (p.failed ?? []).map((f) => `${f.name}${f.url ? ` (${f.url})` : ""}`).join(", ") || "a check";
  return `CI failed on PR #${p.number} (${p.url}): ${checks}. Read the failing check's log; if its link needs a login you don't have, ask me to paste the log. Find the cause, fix it on this branch and run the relevant tests locally. Don't push: tell me what you changed.`;
};

// Amber from 70%, red from 90%, as the usage bars.
const pctColor = (v, t) => (v == null ? t.dim : v >= 90 ? t.blocked : v >= 70 ? t.working : t.foreground);

// An area graph of the last readings, newest on the right; `max` fixes the scale (100 for percentages), else it fits.
function spark(id, values, color, max) {
  const top = max ?? Math.max(1, ...values), H = 26;
  const pad = Array(Math.max(0, HISTORY - values.length)).fill(null);
  return h_flex().id(id).h(H).w_full().items_end().overflow_hidden().children([...pad, ...values].map((v, i) => {
    const px = v == null ? 0 : Math.max(2, Math.round((H * Math.min(v, top)) / top));
    return v_flex().id(`${id}-${i}`).flex_1().h(px).min_w(0)
      .when(px > 0, (el) => el.child(div().h(2).w_full().bg(color)).when(px > 2, (e) => e.child(div().h(px - 2).w_full().bg(color).opacity(0.3))));
  }));
}

export default class CcStatus extends View {
  init(_props, cx) {
    this.cx = cx;
    // Opened as a popup by the System pill: only the card. It says it's open, so the bar reads more often and the
    // busiest processes too.
    if (props()?.card === "system") {
      this.card = true;
      setShared("cc.system.cardAt", Date.now());
      cx.timer.every(1500, (cx) => { setShared("cc.system.cardAt", Date.now()); cx.notify(); });
      return;
    }
    this.roots = {};
    this.remotes = {};
    this.busy = false;
    this.lastRun = 0;
    this.reviewsAt = 0;
    this.error = null;
    this.reading = new Set();
    this.jiraBusy = false;
    this.handled = { request: shared("cc.jira.request") ?? 0, move: shared("cc.jira.move")?.at ?? 0, issue: shared("cc.jira.issue.request")?.at ?? 0,
      slackRequest: shared("cc.slack.request") ?? 0, slackAction: shared("cc.slack.action")?.at ?? 0 };
    this.slackBusy = false;
    this.slackPath = `${appHome()}/data/cc-slack/state.json`;
    this.slackQueue = Promise.resolve();
    this.standupPath = `${appHome()}/data/cc-standup/standup.json`;
    this.standupBusy = false;
    this.handled.standup = shared("cc.standup.request") ?? 0;
    this.handled.standupAction = shared("cc.standup.action")?.at ?? 0;
    this.su = {};
    this.suQueue = Promise.resolve();
    this.settings = withDefaults({});
    this.settingsPath = `${appHome()}/command-center.json`;
    this.handled.settings = shared("cc.settings.update")?.at ?? 0;
    this.handled.restore = shared("cc.restore.action")?.at ?? 0;
    this.handled.answer = shared("cc.asks.answer")?.at ?? 0;
    this.handled.prs = shared("cc.prs.request") ?? 0;
    this.prsAt = 0;
    this.screenSeq = new Map(); // address -> the agent's seq when its screen was last read
    this.snapshotPath = `${appHome()}/data/cc-sessions/snapshot.json`;
    this.resumed = new Map(); // address -> until when a just-resumed one stays off the list (ms)
    this.claudeArgv = ["claude"];
    cx.spawn(async () => {
      const found = (await knownAgents().catch(() => [])).find((a) => a.key === "claude");
      if (found?.run?.length) this.claudeArgv = found.run;
    });
    // Settings first, then what the last sweep saved (dropping a "running" left by a build replaced mid-sweep).
    // Only then the first tick: before this, the schedule would think Slack was never swept.
    cx.spawn(async (cx) => {
      await this.readSettings();
      if (this.settings.demo) { await this.loadDemo(); return; }
      await this.slackChange(() => ({ running: false }));
      try { this.su = JSON.parse(await fs.readFile(this.standupPath, "utf8")); } catch { this.su = {}; }
      if (!this.su.bullets && this.su.text) this.su.bullets = toBullets(this.su.text);
      this.publishStandup({ running: false, asking: false });
      this.tick(cx);
      this.sessions(cx);
    });
    cx.timer.every(60_000, (cx) => this.tick(cx));
    cx.timer.every(15_000, (cx) => this.sessions(cx));
    cx.timer.every(1000, (cx) => this.system(cx));
    // `herdr-app do cc-status.jira` / `cc-status.github` / `cc-status.prs`: check now; `cc-status.system`: the System card.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "jira") this.jira(cx, true);
        if (c === "github") this.refresh(cx, true);
        if (c === "prs") this.prList(cx, true);
        if (c === "slack") this.slack(cx, true);
        if (c === "standup") this.standup(cx);
        if (c === "usage") this.usage(cx, true);
        if (c === "resume") this.inSessions(cx, () => this.resumeAll());
        if (c === "system") this.openSystemCard();
        if (c === "settings") openOverlay({ mod: "cc-settings", kind: "dialog", width: 640, height: 0.85 });
        cx.notify();
      }
    });
  }

  // Claude and Codex plan usage into shared "cc.usage". Claude's endpoint is rate-limited, so failures back off;
  // a click (forced) asks at once, but not twice within 30 seconds.
  usage(cx, forced = false) {
    const now = Date.now();
    this.usageState ??= { next: 0, failures: 0, last: 0 };
    const u = this.usageState;
    if (this.usageBusy || (forced ? now - u.last < 30_000 : now < u.next)) return;
    this.usageBusy = true;
    u.last = now;
    u.next = now + USAGE_EVERY;
    cx.spawn(async (cx) => {
      const prev = shared("cc.usage") ?? {};
      const out = { ...prev };
      try {
        out.claude = this.settings.usage.claude ? { windows: await claudeUsage({ extra: this.settings.usage.extra !== false }), at: Date.now(), error: null } : null;
        u.failures = 0;
      } catch (e) {
        u.failures = Math.min(u.failures + 1, 8);
        u.next = Date.now() + backoff(u.failures, e.retryAfter);
        out.claude = { ...(prev.claude ?? {}), error: String(e?.message ?? e).slice(0, 120) };
      }
      try {
        const windows = this.settings.usage.codex ? await codexUsage() : null;
        out.codex = windows ? { windows, at: Date.now(), error: null } : prev.codex ?? null;
      } catch (e) {
        out.codex = { ...(prev.codex ?? {}), error: String(e?.message ?? e).slice(0, 120) };
      }
      if (!same(out, prev)) setShared("cc.usage", out);
      this.usageBusy = false;
      cx.notify();
    });
  }

  // The settings file, read again each minute so hand edits apply; call from inside a task.
  async readSettings() {
    const { settings, error } = await loadSettings(this.settingsPath);
    this.settingsError = error;
    if (!same(settings, this.settings) || !shared("cc.settings")) { this.settings = settings; this.publishSettings(); }
  }

  // What every mod reads: the settings, plus `roots` (repoRoots, or the parents of the repos open in Herdr).
  publishSettings() {
    const next = { ...this.settings, roots: this.settings.repoRoots ?? this.autoRoots ?? [], file: this.settingsPath, fileError: this.settingsError ?? null };
    if (!same(next, shared("cc.settings"))) setShared("cc.settings", next);
  }

  // The folders that hold the repos open in local spaces, for settings with no repoRoots.
  async findAutoRoots() {
    const parents = new Set();
    for (const s of spaces()) {
      if (s.machine) continue;
      const tabIds = new Set(s.tabs.map((t) => t.id));
      for (const p of panes().filter((x) => tabIds.has(x.tab) && x.cwd)) {
        const repo = await this.repoOf(p.cwd);
        if (repo) parents.add(repo.replace(/\/[^/]+$/, ""));
      }
    }
    const roots = [...parents].sort();
    if (!same(roots, this.autoRoots)) { this.autoRoots = roots; this.publishSettings(); }
  }

  // Demo mode (settings "demo": true, used by scripts/preview.mjs): no fetching and no Claude runs; the shared
  // state comes from command-center-demo.json beside the settings, with times given as seconds ago.
  async loadDemo() {
    let demo = {};
    try { demo = JSON.parse(await fs.readFile(`${appHome()}/command-center-demo.json`, "utf8")); } catch { return; }
    const now = Date.now();
    const ago = (v) => (Array.isArray(v) ? v.map(ago) : v && typeof v === "object"
      ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, /^(at|lastAt|tickedAt|resetsAt|updatedAt|updated)$/.test(k) && typeof x === "number" ? now - x * 1000 : ago(x)]))
      : v);
    for (const [key, value] of Object.entries(ago(demo.shared ?? {}))) setShared(key, value);
    if (demo.standup) { this.su = ago(demo.standup); this.publishStandup({ running: false, asking: false }); }
  }

  // Claude Code sessions, from one look every 15 seconds: `hc ls`, then for each local Claude terminal (and each one
  // the snapshot remembers) `hc get`, its ~/.claude/sessions/<pid>.json and the end of its transcript. Publishes
  // "cc.sessions" ({ [address]: { sessionId, cwd, pid, model, label } }) and "cc.restore" (sessions a reboot or a
  // herdr-core restart stopped: { lost: [{ address, sessionId, cwd, where }], since, busy }, for the Inbox), and keeps
  // the snapshot in data/cc-sessions/snapshot.json. The rules are in sessions.js.
  sessions(cx) {
    if (this.settings.demo || this.sessionsQueued) return;
    this.sessionsQueued = true;
    this.inSessions(cx, async () => { this.sessionsQueued = false; await this.lookAtSessions(); });
  }

  // Looks, Resume and Dismiss take turns, so none works from a snapshot another is changing.
  inSessions(cx, fn) {
    const mine = (this.sessionsQueue ?? Promise.resolve()).then(fn).catch((e) => console.log(`cc-status sessions: ${e?.message ?? e}`));
    this.sessionsQueue = mine;
    cx.spawn(async (cx) => { await mine; cx.notify(); });
  }

  async hcGet(address) {
    const g = await hc(["get", address, "--json"]).catch(() => null);
    try { return g?.code === 0 ? JSON.parse(g.stdout) : null; } catch { return null; }
  }

  async lookAtSessions() {
    if (!this.snapshot) {
      try { this.savedSnapshot = await fs.readFile(this.snapshotPath, "utf8"); } catch { this.savedSnapshot = null; }
      try { const o = JSON.parse(this.savedSnapshot); if (o?.version === 1 && o.sessions) this.snapshot = o; } catch { /* none yet */ }
      this.snapshot ??= { version: 1, sessions: {} };
      const b = await exec("sysctl", ["-n", "kern.bootsessionuuid"]).catch(() => null);
      this.bootId = b?.code === 0 && b.stdout.trim() ? b.stdout.trim() : null;
    }
    // Any failure to list skips this look: nothing is forgotten on a bad read.
    const ls = await hc(["ls", "--all", "--json"]).catch(() => null);
    let rows = null;
    try { rows = ls?.code === 0 ? JSON.parse(ls.stdout).terminals : null; } catch { /* skip */ }
    if (!Array.isArray(rows)) return;
    const live = new Set(rows.filter((r) => r.state === "live").map((r) => r.address));
    const gets = {}, procs = {}, out = {};
    for (const address of candidates(rows, this.snapshot)) {
      if (!live.has(address)) continue;
      const info = await this.hcGet(address);
      if (!info) continue;
      gets[address] = info;
      if (!isClaude(info)) continue;
      const s = parseSession(await fs.readFile(`${home()}/.claude/sessions/${info.foreground.pid}.json`, "utf8").catch(() => ""));
      if (!s) continue;
      procs[info.foreground.pid] = s;
      const cwd = s.cwd ?? info.cwd ?? null;
      const model = cwd ? await this.transcriptModel(this.transcriptPath(cwd, s.sessionId)) : null;
      out[address] = { sessionId: s.sessionId, cwd, pid: info.foreground.pid, model, label: modelLabel(model) };
    }
    if (!same(out, shared("cc.sessions"))) setShared("cc.sessions", out);
    const { snapshot, lost } = nextSnapshot(this.snapshot, { rows, gets, sessions: procs }, this.bootId, Date.now());
    this.snapshot = snapshot;
    this.lost = lost;
    await this.saveSnapshot();
    this.publishRestore();
  }

  transcriptPath(cwd, sessionId) {
    return `${home()}/.claude/projects/${projectDir(cwd)}/${sessionId}.jsonl`;
  }

  async saveSnapshot() {
    if (!this.snapshot) return;
    const text = JSON.stringify(this.snapshot, null, 2) + "\n";
    if (text === this.savedSnapshot) return;
    await fs.mkdir(this.snapshotPath.replace(/\/[^/]+$/, ""), { recursive: true });
    await fs.writeFile(this.snapshotPath, text);
    this.savedSnapshot = text;
  }

  // Stopped sessions for the Inbox; one just resumed stays off the list until Claude shows in front again.
  publishRestore() {
    const now = Date.now();
    for (const [a, until] of this.resumed) if (until <= now) this.resumed.delete(a);
    const lost = (this.lost ?? []).filter((l) => !this.resumed.has(l.address));
    const prev = shared("cc.restore") ?? {};
    const next = { lost, since: lost.length ? (prev.lost?.length ? prev.since : now) : null, busy: Boolean(this.restoring) };
    if (!same(next, prev)) setShared("cc.restore", next);
  }

  // Types `cd <folder> && claude --resume <id>` into each stopped session's shell, if it's still an idle shell
  // and the transcript is still there.
  async resumeAll() {
    const todo = (this.lost ?? []).filter((l) => !this.resumed.has(l.address));
    if (!todo.length) return;
    this.restoring = true;
    this.publishRestore();
    let done = 0;
    try {
      for (const l of todo) {
        const name = l.where || l.address;
        try {
          if (!l.cwd) { notify({ title: `No folder recorded for ${name}`, level: "warning" }); continue; }
          if (!canSend(await this.hcGet(l.address))) { notify({ title: `${name} is busy, so it was left alone`, level: "warning" }); continue; }
          const t = await exec("test", ["-s", this.transcriptPath(l.cwd, l.sessionId)]).catch(() => null);
          if (t?.code !== 0) {
            notify({ title: `Nothing to resume in ${name}`, body: "Its conversation file is gone.", level: "warning" });
            delete this.snapshot.sessions[l.address];
            this.lost = this.lost.filter((x) => x.address !== l.address);
            continue;
          }
          const r = await hc(["send", l.address, resumeLine(l, this.claudeArgv)]);
          if (r.code !== 0) throw new Error(r.stderr || r.stdout);
          this.resumed.set(l.address, Date.now() + 60_000);
          done++;
        } catch (e) {
          notify({ title: `Could not resume ${name}`, body: String(e?.message ?? e).slice(0, 160), level: "error" });
        }
      }
      if (done) notify({ title: `Resumed ${done} Claude session${done === 1 ? "" : "s"}`, level: "success" });
    } finally {
      this.restoring = false;
      await this.saveSnapshot();
      this.publishRestore();
    }
  }

  // Forgets the stopped sessions: they won't be offered again.
  async dismissAll() {
    if (!this.snapshot) return;
    for (const l of this.lost ?? []) delete this.snapshot.sessions[l.address];
    this.lost = [];
    await this.saveSnapshot();
    this.publishRestore();
  }

  async transcriptModel(file) {
    for (const bytes of [256 * 1024, 4 * 1024 * 1024]) {
      const r = await exec("tail", ["-c", String(bytes), file]).catch(() => null);
      if (r?.code !== 0) return null;
      const model = lastModel(r.stdout);
      if (model || r.stdout.length < bytes / 2) return model;
    }
    return null;
  }

  // The System pill's readings into shared "cc.system": { at, cpu, mem, disk, down, up, ..., history, detail }.
  // Every system.everySec seconds, or every 2 while the card is open (then with the busiest processes too).
  system(cx) {
    const st = this.settings.system ?? {};
    if (this.settings.demo || this.systemBusy) return;
    if (!st.enabled) { if (shared("cc.system")) setShared("cc.system", null); this.systemPrev = null; return; }
    const open = Date.now() - (shared("cc.system.cardAt") ?? 0) < 4000;
    if (Date.now() - (this.systemPrev?.at ?? 0) < (open ? 2000 : Math.max(2, st.everySec ?? 5) * 1000) - 100) return;
    this.systemBusy = true;
    cx.spawn(async (cx) => {
      try {
        const [s, detail] = await Promise.all([readStats(exec, this.systemPrev), open ? readDetail(exec) : null]);
        this.systemPrev = s;
        this.systemHistory = pushHistory(this.systemHistory, s);
        const { net, ...shown } = s;
        setShared("cc.system", { ...shown, history: this.systemHistory, detail: detail ?? (open ? shared("cc.system")?.detail ?? null : null) });
      } catch (e) {
        console.log(`cc-status system: ${e?.message ?? e}`);
      } finally {
        this.systemBusy = false;
        cx.notify();
      }
    });
  }

  fixCi(p) {
    run("tab.new", { space: p.space, name: `fix CI #${p.number}`, folder: p.repo, argv: this.claudeArgv, task: fixCiTask(p) });
  }

  // The open PR of the shown space's branch (else of the space), as a chip: number, CI state, review.
  prChip(t, space) {
    const all = shared("cc.github")?.prs ?? [], branch = space?.branch;
    const pr = all.find((p) => p.space === space?.id && p.branch === branch) ?? all.find((p) => branch && p.branch === branch)
      ?? all.find((p) => p.space === space?.id);
    if (!pr) return null;
    const ci = { pass: ["✓ CI", t.done], pending: ["◌ CI", t.working], fail: ["✕ CI", t.blocked] }[pr.ci];
    const review = { APPROVED: ["approved", t.done], CHANGES_REQUESTED: ["changes requested", t.blocked] }[pr.review];
    const tip = [pr.title, pr.ci === "fail" ? `Failed: ${(pr.failed ?? []).map((f) => f.name).join(", ")}` : null, "Click to open the PR"].filter(Boolean).join("\n");
    return h_flex().gap(6).items_center()
      .child(h_flex().id("cc-pr").h(20).px(7).gap(5).items_center().rounded(5).border_1().border_color(t.border).bg(t.raised).cursor_pointer()
        .hover((s) => s.bg(t.hover)).tooltip(tip).on_click(() => exec("open", [pr.url]))
        .child(div().font_medium().text_color(t.foreground).child(`#${pr.number}`))
        .when(Boolean(ci), (el) => el.child(div().text_color(ci[1]).child(ci[0])))
        .when(Boolean(review), (el) => el.child(div().text_color(review[1]).child(`· ${review[0]}`)))
        .when(Boolean(pr.draft), (el) => el.child(div().text_color(t.dim).child("· draft"))))
      .when(pr.ci === "fail", (el) => el.child(div().id("cc-pr-fix").text_color(t.blocked).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .tooltip("Start Claude on the failing check in a new tab").on_click(() => this.fixCi(pr)).child("Fix CI")));
  }

  // CPU, memory, disk and network in the bar; a click opens the card.
  systemPill(t) {
    const s = shared("cc.system");
    if (!s) return null;
    const pct = (name, v) => h_flex().gap(4).child(div().text_color(t.dim).child(name)).child(div().text_color(pctColor(v, t)).child(v == null ? "–" : `${v}%`));
    return h_flex().id("cc-system").gap(10).items_center().cursor_pointer().hover((st) => st.opacity(0.8))
      .tooltip("Click for history and the busiest processes")
      .on_click(() => this.openSystemCard())
      .child(pct("CPU", s.cpu)).child(pct("Mem", s.mem)).child(pct("Disk", s.disk))
      .child(div().text_color(t.dim).child(`↓${fmtRate(s.down)} ↑${fmtRate(s.up)}`));
  }

  openSystemCard() {
    openOverlay({ mod: "cc-status", kind: "popup", width: 320, height: 560, props: { card: "system" } });
  }

  systemCard(t) {
    const s = shared("cc.system"), h = s?.history ?? {}, d = s?.detail;
    const section = (id) => v_flex().id(id).p(10).gap(7).rounded(8).bg(t.background).border_1().border_color(t.border);
    const head = (label, value, color) => h_flex().items_center().gap(8).text_size(12)
      .child(div().flex_1().font_semibold().child(label)).child(div().font_medium().text_color(color ?? t.foreground).child(value));
    const small = (text) => div().text_size(10.5).text_color(t.dim).child(text);
    const procs = (list, key) => v_flex().gap(2).children((list ?? []).map((p, i) => h_flex().id(`pr-${key}-${i}`).gap(6).text_size(11)
      .child(div().flex_1().truncate().text_color(t.muted).child(p.name))
      .child(div().text_color(t.dim).child(key === "cpu" ? `${p.cpu.toFixed(1)}%` : fmtBytes(p.bytes)))));
    const body = !s ? [small("No readings yet.")] : [
      section("sys-cpu").child(head("CPU", s.cpu == null ? "–" : `${s.cpu}%`, pctColor(s.cpu, t)))
        .child(spark("sp-cpu", h.cpu ?? [], pctColor(s.cpu, t), 100))
        .when(Boolean(d?.cores), (el) => el.child(small(`${d.cores} cores${d.load ? ` · load ${d.load.map((n) => n.toFixed(2)).join(" ")}` : ""}`)))
        .when(Boolean(d?.procs), (el) => el.child(procs(d.procs.cpu, "cpu"))),
      section("sys-mem").child(head("Memory", s.memUsed != null && s.memTotal ? `${fmtBytes(s.memUsed)} / ${fmtBytes(s.memTotal)}` : "–", pctColor(s.mem, t)))
        .child(spark("sp-mem", h.mem ?? [], pctColor(s.mem, t), 100))
        .when(Boolean(d?.swap?.total), (el) => el.child(small(`Swap ${fmtBytes(d.swap.used)} / ${fmtBytes(d.swap.total)}`)))
        .when(Boolean(d?.procs), (el) => el.child(procs(d.procs.mem, "mem"))),
      section("sys-disk").child(head("Disk", s.diskTotal ? `${fmtBytes(s.diskUsed)} / ${fmtBytes(s.diskTotal)}` : "–", pctColor(s.disk, t)))
        .child(div().h(5).w_full().rounded(3).bg(t.raised).overflow_hidden().child(div().h_full().w(Math.round(2.76 * (s.disk ?? 0))).rounded(3).bg(pctColor(s.disk, t)))),
      section("sys-net").child(head("Network", `↓ ${fmtRate(s.down)}/s  ↑ ${fmtRate(s.up)}/s`))
        .child(spark("sp-down", h.down ?? [], t.accent)).child(spark("sp-up", h.up ?? [], t.muted)),
    ];
    return v_flex().id("cc-system-card").size_full().p(8).gap(8).bg(t.popover).text_color(t.foreground).text_size(12)
      .overflow_y_scrollbar().children(body)
      .child(small(d ? "Every 2 seconds while this is open" : "Reading the busiest processes…"));
  }

  tick(cx) {
    if (this.settings.demo) { cx.notify(); return; }
    const st = this.settings, now = Date.now(), hour = new Date().getHours();
    cx.spawn(async () => { await this.readSettings(); if (!st.repoRoots) await this.findAutoRoots(); });
    this.usage(cx);
    // GitHub's interval also paces Bitbucket: one PR check covers both.
    if ((st.github.enabled || st.bitbucket.enabled) && now - this.lastRun >= st.github.everyMin * 60_000) this.refresh(cx, false);
    if (now - this.prsAt >= st.prs.everyMin * 60_000) this.prList(cx);
    // While a connector isn't connected, scheduled runs wait; opening the panel or Check again asks.
    const j = shared("cc.jira") ?? {};
    if (st.jira.enabled && !j.notConnected && inHours(hour, st.jira.hours)
      && now - Math.max(j.at ?? 0, j.failedAt ?? 0, this.jiraStarted ?? 0) >= st.jira.everyMin * 60_000) this.jira(cx);
    // this.slackStarted also counts: a sweep whose result failed to save must not rerun every minute.
    const sl = shared("cc.slack") ?? {};
    if (st.slack.enabled && !sl.notConnected && inHours(hour, st.slack.hours)
      && now - Math.max(sl.lastAt ?? 0, sl.failedAt ?? 0, this.slackStarted ?? 0) >= st.slack.everyMin * 60_000) this.slack(cx);
    // Standup at settings' times; a slot missed while Herdr was closed or asleep runs once within 12 hours.
    // A draft written after the slot's time (Write now, say) already covers it.
    // A draft you've edited for that day is yours: the slot passes without a run.
    const slot = st.standup.enabled ? standupSlot(new Date(), st.standup.times, st.standup.weekdaysOnly) : null, su = this.su;
    if (slot && slot.id !== su.slot && (su.at ?? 0) < slot.at && now - slot.at < 12 * 3600_000
      && now - (this.standupStarted ?? 0) > 30 * 60_000) {
      if (su.edited && su.key === windowFor(new Date(slot.at), st.standup.cutover).key) cx.spawn(async () => { await this.changeStandup((s) => { s.slot = slot.id; }); });
      else this.standup(cx, slot);
    }
    cx.notify();
  }

  // What the Inbox footer and the Standup pane read: the draft without its undo history.
  publishStandup(status = {}) {
    const { history, ...rest } = this.su;
    this.suStatus = { ...(this.suStatus ?? {}), ...status };
    setShared("cc.standup", { ...rest, text: toText(this.su.bullets), canUndo: Boolean(history?.length), ...this.suStatus });
  }

  // One change at a time, saved and published; call from inside a cx.spawn task.
  async changeStandup(change, status = {}) {
    const before = this.suQueue;
    let release;
    this.suQueue = new Promise((r) => { release = r; });
    await before;
    try {
      change(this.su);
      await fs.mkdir(this.standupPath.replace(/\/[^/]+$/, ""), { recursive: true });
      await fs.writeFile(this.standupPath, JSON.stringify(this.su, null, 2));
      this.publishStandup(status);
    } catch (e) {
      console.log("cc-status standup:", e);
    } finally {
      release();
    }
  }

  standup(cx, slot = null) {
    if (this.standupBusy) return;
    this.standupBusy = true;
    this.standupStarted = Date.now();
    // A scheduled run writes the day its slot belongs to, even when caught up later.
    const win = windowFor(slot ? new Date(slot.at) : new Date(), this.settings.standup.cutover);
    this.publishStandup({ running: true, error: null });
    cx.spawn(async (cx) => {
      try {
        const bb = this.settings.bitbucket.enabled ? await this.bitbucket().catch(() => null) : null;
        const local = await gatherLocal(win, bb, this.settings.github.enabled);
        // With a Jira token the day's Jira work is read here, free, and the run gets it as facts.
        const api = this.settings.jira.enabled ? await this.jiraApi().catch(() => null) : null;
        if (api) local.jira = await api.dayWork(standupJql(win), win.from, win.to).catch(() => undefined);
        const jira = { ...this.settings.jira, site: this.settings.jira.site || shared("cc.jira")?.site || "" };
        const r = await this.claude(standupPrompt(win, local, jira), STANDUP_TOOLS, ["--json-schema", STANDUP_SCHEMA], STANDUP_TIMEOUT, this.settings.standup.model, "1");
        const out = JSON.parse(r.stdout || "{}");
        const s = out.structured_output;
        if (!s?.text) throw new Error(String(out.result || s?.error || r.stderr || `claude exited ${r.code}`).split("\n")[0]);
        await this.changeStandup((st) => {
          // A rewrite of the same day can be undone; a new day starts fresh.
          if (st.key === win.key) remember(st); else st.history = [];
          Object.assign(st, { key: win.key, label: win.label, date: win.date, bullets: toBullets(s.text), edited: false,
            note: s.error || null, at: Date.now(), slot: slot?.id ?? st.slot ?? null,
            sources: { commits: local.commits.length, prs: local.prs.length, tasks: local.tasks.length, asks: local.slack.length }, cost: out.total_cost_usd });
        }, { running: false, error: null });
      } catch (e) {
        // A failed scheduled run still uses up its slot; Write now retries.
        const error = String(e?.message ?? e).slice(0, 160);
        await this.changeStandup((st) => { if (slot) st.slot = slot.id; }, { running: false, error });
      } finally {
        this.standupBusy = false;
        cx.notify();
      }
    });
  }

  // Edits from the Standup pane; "ask" has Claude change one bullet or the whole draft.
  standupAction(cx, a) {
    if (a.op !== "ask") { cx.spawn(async () => { await this.changeStandup((st) => applyEdit(st, a)); }); return; }
    if (this.suAsking || !this.su.bullets?.length) return;
    this.suAsking = true;
    this.publishStandup({ asking: a.id ?? "all", askError: null });
    cx.spawn(async (cx) => {
      try {
        const r = await this.claude(askPrompt(this.su, a.instruction, a.id), ["ToolSearch"], ["--json-schema", ASK_SCHEMA], 180_000, this.settings.standup.model, "0.3");
        const out = JSON.parse(r.stdout || "{}");
        const bullets = out.structured_output?.bullets;
        if (!Array.isArray(bullets)) throw new Error(String(out.result || r.stderr || `claude exited ${r.code}`).split("\n")[0]);
        await this.changeStandup((st) => applyAsk(st, a.id, bullets), { asking: false });
      } catch (e) {
        this.publishStandup({ asking: false, askError: String(e?.message ?? e).slice(0, 160) });
      } finally {
        this.suAsking = false;
        cx.notify();
      }
    });
  }

  // format "stream-json" keeps every tool call and result in stdout, one JSON object per line (see jira.js).
  claude(prompt, tools, extra, timeout, model = "haiku", budget = "0.5", format = "json") {
    const dir = `${appHome()}/data/cc-claude`;
    return exec("mkdir", ["-p", dir]).then(() => exec(`${home()}/.local/bin/claude`, [
      "-p", prompt, "--model", model, "--tools", "ToolSearch", "--allowedTools", tools.join(","),
      "--output-format", format, ...(format === "stream-json" ? ["--verbose"] : []),
      "--no-session-persistence", "--max-budget-usd", budget, ...extra,
    ], { cwd: dir, timeout }));
  }

  // Reads, changes and writes the Slack state one at a time, so a tick never races a sweep.
  // Awaited from inside a cx.spawn task: Herdr calls like setShared need one.
  async slackChange(change) {
    const before = this.slackQueue;
    let release;
    this.slackQueue = new Promise((r) => { release = r; });
    await before;
    try {
      const state = await loadState(this.slackPath);
      const status = change(state) ?? {};
      await saveState(this.slackPath, state);
      setShared("cc.slack", publish(state, { ...(shared("cc.slack") ?? {}), ...status }));
    } catch (e) {
      console.log("cc-status slack:", e);
    } finally {
      release();
    }
  }

  // forced: you asked (Check now), so it runs even when Claude Code says Slack needs a sign-in.
  slack(cx, forced = false) {
    if (this.slackBusy) return;
    this.slackBusy = true;
    this.slackStarted = Date.now();
    cx.spawn(async (cx) => {
      const started = Date.now();
      if (!forced && await needsAuth("Slack")) {
        await this.slackChange(() => ({ running: false, notConnected: true, error: null, failedAt: started }));
        this.slackBusy = false;
        return;
      }
      setShared("cc.slack", { ...(shared("cc.slack") ?? {}), running: true });
      try {
        const state = await loadState(this.slackPath);
        const r = await this.claude(slackPrompt(state, started), SLACK_TOOLS, ["--json-schema", SLACK_SCHEMA], SLACK_TIMEOUT, this.settings.slack.model, "1");
        const out = JSON.parse(r.stdout || "{}");
        const s = out.structured_output;
        if (!s) throw new Error(String(out.result || r.stderr || `claude exited ${r.code}`).split("\n")[0]);
        if (s.connected === false) {
          await this.slackChange(() => ({ running: false, notConnected: true, error: null, failedAt: started }));
          return;
        }
        if (s.error) throw new Error(s.error);
        let fresh = [];
        await this.slackChange((st) => {
          fresh = merge(st, s, started);
          st.runs = [...st.runs, { at: started, ok: true, cost: out.total_cost_usd, items: s.items.length }].slice(-50);
          return { running: false, error: null, failedAt: null, notConnected: false };
        });
        for (const it of fresh.slice(0, 3)) notify({ title: `${it.from} in ${it.channel}`, body: it.text, level: "warning", timeout: 15_000 });
      } catch (e) {
        const error = String(e?.message ?? e).slice(0, 160);
        await this.slackChange((st) => { st.runs = [...st.runs, { at: started, ok: false, error }].slice(-50); return { running: false, error, failedAt: Date.now() }; });
      } finally {
        this.slackBusy = false;
        cx.notify();
      }
    });
  }

  // forced: you asked (panel, Check again, status bar), so it runs even when Claude Code says Jira needs a sign-in.
  jira(cx, forced = false) {
    if (this.jiraBusy) return;
    this.jiraBusy = true;
    this.jiraStarted = Date.now();
    cx.spawn(async (cx) => {
      const prev = shared("cc.jira") ?? {};
      // A Jira API token (settings jira.keychain) and a site: Jira's REST API, free. A token that fails shows its
      // error rather than quietly paying for a connector run. No token or no site: the connector, as below.
      let api = null;
      try { api = await this.jiraApi(); } catch (e) {
        setShared("cc.jira", { ...prev, running: false, notConnected: false, via: "api", error: String(e?.message ?? e).slice(0, 160), failedAt: Date.now() });
        this.jiraBusy = false;
        return cx.notify();
      }
      if (api) {
        setShared("cc.jira", { ...prev, running: true });
        try {
          const s = await api.issues(this.settings.jira.jql);
          setShared("cc.jira", { issues: s.issues, site: s.site, partial: s.partial, at: Date.now(), running: false, notConnected: false, error: null, via: "api", user: api.me?.displayName ?? "" });
        } catch (e) {
          setShared("cc.jira", { ...prev, running: false, via: "api", error: String(e?.message ?? e).slice(0, 160), failedAt: Date.now() });
        } finally {
          this.jiraBusy = false;
          cx.notify();
        }
        return;
      }
      if (!forced && await needsAuth(JIRA_CONNECTOR)) {
        setShared("cc.jira", { ...prev, running: false, notConnected: true, error: null, failedAt: Date.now() });
        this.jiraBusy = false;
        return;
      }
      setShared("cc.jira", { ...prev, running: true });
      try {
        const j = this.settings.jira;
        const r = await this.claude(searchPrompt(j), JIRA_READ, [], JIRA_TIMEOUT, j.model, "0.5", "stream-json");
        const s = readSearch(r.stdout, r.stderr || (r.code ? `claude exited ${r.code}` : ""));
        if (s.notConnected) setShared("cc.jira", { ...prev, running: false, notConnected: true, error: null, failedAt: Date.now() });
        else if (s.error) setShared("cc.jira", { ...prev, running: false, notConnected: false, error: s.error, failedAt: Date.now() });
        else {
          setShared("cc.jira", { issues: s.issues, site: s.site, partial: s.partial, at: Date.now(), running: false, notConnected: false, error: null, via: "connector" });
          // The first fetch with no site set found it: saved, so later runs skip that lookup (and can use a token).
          if (!j.site && s.site) setShared("cc.settings.update", { at: Date.now(), patch: { jira: { site: s.site } } });
        }
      } catch (e) {
        setShared("cc.jira", { ...prev, running: false, error: String(e?.message ?? e).slice(0, 160), failedAt: Date.now() });
      } finally {
        this.jiraBusy = false;
        cx.notify();
      }
    });
  }

  // A Jira API session (the token read from the Keychain now), or null with no token or no site yet: then the
  // connector does the work. The client is kept only to remember the cloud id and who you are.
  async jiraApi() {
    const { keychain = "herdr-jira", site } = this.settings.jira;
    if (this.jiraClient?.keychain !== keychain) this.jiraClient = { keychain, client: jiraApiClient({ run: exec, fetch, keychain }) };
    return this.jiraClient.client.session(site || shared("cc.jira")?.site || "");
  }

  // Start from issue asks for this; the dialog closes before a headless run could finish. With a token it's one
  // API call. Through the connector, whether the issue moved is read from transitionJiraIssue's own result, not
  // from what the model says.
  moveToStarted(cx, identifier) {
    cx.spawn(async (cx) => {
      let ok, said = "", stderr = "";
      const api = await this.jiraApi().catch((e) => { said = String(e?.message ?? e); return null; });
      if (api) ({ ok, said } = await api.moveToStarted(identifier).catch((e) => ({ ok: false, said: String(e?.message ?? e) })));
      else if (said) ok = false;
      else {
        const prompt = movePrompt({ site: this.settings.jira.site || shared("cc.jira")?.site || "", identifier });
        const r = await this.claude(prompt, JIRA_WRITE, [], 180_000, "haiku", "0.5", "stream-json").catch((e) => ({ code: 1, stdout: "", stderr: String(e) }));
        ({ ok, said } = readMove(r.stdout));
        stderr = r.stderr ?? "";
      }
      notify({ title: ok ? `${identifier} moved to In Progress` : `Couldn't move ${identifier}`, body: ok ? undefined : (said || stderr).slice(0, 160), level: ok ? "success" : "warning" });
      this.jira(cx);
    });
  }

  // The Start dialog's request for a whole issue (shared "cc.jira.issue.request" { key, at }), answered as
  // "cc.jira.issue" { at, key, full } or { at, key, error }, or { at, key, unavailable } with no token, so the
  // dialog reads it through the connector itself.
  answerIssue(cx, req) {
    cx.spawn(async () => {
      const reply = { at: req.at, key: req.key };
      try {
        const api = await this.jiraApi();
        if (api) reply.full = await api.issue(req.key); else reply.unavailable = true;
      } catch (e) { reply.error = String(e?.message ?? e).slice(0, 160); }
      setShared("cc.jira.issue", reply);
    });
  }

  syncRequests(cx) {
    if (this.settings.demo) return;
    // Settings changes from the dialog or the Start dialog: merged, saved, published.
    const up = shared("cc.settings.update");
    if (up?.at > this.handled.settings) {
      this.handled.settings = up.at;
      const next = patch(this.settings, up.patch);
      cx.spawn(async () => {
        try { await saveSettings(this.settingsPath, next); this.settings = next; this.settingsError = null; }
        catch (e) { this.settingsError = String(e?.message ?? e); }
        this.publishSettings();
        if (!next.repoRoots) await this.findAutoRoots();
      });
    }
    const request = shared("cc.jira.request") ?? 0, move = shared("cc.jira.move");
    if (request > this.handled.request) { this.handled.request = request; this.jira(cx, true); }
    if (move?.at > this.handled.move) { this.handled.move = move.at; this.moveToStarted(cx, move.identifier); }
    const ireq = shared("cc.jira.issue.request");
    if (ireq?.at > this.handled.issue) { this.handled.issue = ireq.at; this.answerIssue(cx, ireq); }
    const ureq = shared("cc.usage.request") ?? 0;
    if (ureq > (this.handled.usage ?? 0)) { this.handled.usage = ureq; this.usage(cx, true); }
    const streq = shared("cc.standup.request") ?? 0;
    if (streq > this.handled.standup) { this.handled.standup = streq; this.standup(cx); }
    const sua = shared("cc.standup.action");
    if (sua?.at > this.handled.standupAction) { this.handled.standupAction = sua.at; this.standupAction(cx, sua); }
    const ans = shared("cc.asks.answer");
    if (ans?.at > this.handled.answer) {
      this.handled.answer = ans.at;
      cx.spawn(async (cx) => { await this.answerAsk(ans).catch((e) => console.log(`cc-status answer: ${e?.message ?? e}`)); cx.notify(); });
    }
    const preq = shared("cc.prs.request") ?? 0;
    if (preq > this.handled.prs) { this.handled.prs = preq; this.prList(cx, true); }
    const ra = shared("cc.restore.action");
    if (ra?.at > this.handled.restore) {
      this.handled.restore = ra.at;
      this.inSessions(cx, () => (ra.op === "resume" ? this.resumeAll() : ra.op === "dismiss" ? this.dismissAll() : null));
    }
    const sreq = shared("cc.slack.request") ?? 0, sact = shared("cc.slack.action");
    if (sreq > this.handled.slackRequest) { this.handled.slackRequest = sreq; this.slack(cx, true); }
    if (sact?.at > this.handled.slackAction) {
      this.handled.slackAction = sact.at;
      cx.spawn(async () => { await this.slackChange((st) => { apply(st, sact, Date.now()); }); });
    }
  }

  // The repo's origin URL, asked once per repo.
  async remoteOf(repo) {
    if (!(repo in this.remotes)) {
      const r = await exec("git", ["remote", "get-url", "origin"], { cwd: repo }).catch(() => null);
      this.remotes[repo] = r?.code === 0 ? r.stdout.trim() : "";
    }
    return this.remotes[repo];
  }

  // A Bitbucket session for one refresh (the token is read from the Keychain now), or null when there's no token.
  // The client is kept only to remember who you are; the token never is.
  async bitbucket() {
    const keychain = this.settings.bitbucket.keychain;
    if (this.bb?.keychain !== keychain) this.bb = { keychain, client: bitbucketClient({ run: exec, fetch, keychain }) };
    return this.bb.client.session();
  }

  // What the Settings dialog shows about Bitbucket (shared "cc.bitbucket"): signed in as whom, no token yet, or the error.
  publishBitbucket(bb, errors) {
    const next = !this.settings.bitbucket.enabled ? { enabled: false }
      : bb ? { enabled: true, user: bb.me?.username || bb.me?.display_name || "", error: null, missing: false }
      : { enabled: true, user: null, error: errors.find((e) => e.startsWith("Bitbucket")) ?? null, missing: !errors.some((e) => e.startsWith("Bitbucket")) };
    if (!same(next, shared("cc.bitbucket"))) setShared("cc.bitbucket", next);
  }

  // Bitbucket repos to look for review requests in: those open in Herdr and those under the repo folders
  // (Bitbucket has no search across a workspace). The folder scan is kept for 30 minutes.
  async bitbucketRepos(open) {
    if (!this.scanned || Date.now() - this.scanned.at > 30 * 60_000) this.scanned = { at: Date.now(), repos: await localRepos().catch(() => []) };
    const out = new Map(open);
    for (const repo of this.scanned.repos) {
      const remote = bitbucketRemote(await this.remoteOf(repo));
      if (remote) out.set(`${remote.workspace}/${remote.repo}`, remote);
    }
    return [...out.values()];
  }

  async repoOf(cwd) {
    if (!(cwd in this.roots)) {
      const r = await exec("git", ["rev-parse", "--show-toplevel"], { cwd }).catch(() => null);
      this.roots[cwd] = r?.code === 0 ? r.stdout.trim() : null;
    }
    return this.roots[cwd];
  }

  // One PR lookup per (repo, branch) shown in a local space.
  async targets() {
    const all = panes(), out = new Map();
    for (const s of spaces()) {
      if (s.machine) continue;
      const tabIds = new Set(s.tabs.map((t) => t.id));
      for (const p of all) {
        if (!tabIds.has(p.tab) || !p.cwd || !p.branch || DEFAULT_BRANCHES.has(p.branch)) continue;
        const repo = await this.repoOf(p.cwd);
        const key = `${repo}|${p.branch}`;
        if (repo && !out.has(key)) out.set(key, { space: s.id, spaceName: s.name, repo, branch: p.branch });
      }
    }
    return [...out.values()];
  }

  refresh(cx, forceReviews) {
    if (this.busy) return;
    this.busy = true;
    this.lastRun = Date.now();
    // Repos on bitbucket.org go to Bitbucket's API, the rest to gh. Both land in shared "cc.github" (the name the
    // panels read), each entry with its host. A source that fails keeps its earlier results and shows its error.
    cx.spawn(async (cx) => {
      const st = this.settings, errors = [];
      const fail = (host) => (e) => { errors.push(`${host}: ${String(e?.message ?? e).split("\n")[0]}`); return null; };
      try {
        const prev = shared("cc.github") ?? {};
        const bb = st.bitbucket.enabled ? await this.bitbucket().catch(fail("Bitbucket")) : null;
        this.publishBitbucket(bb, errors);
        const prs = [], open = new Map();
        for (const t of await this.targets()) {
          const remote = bitbucketRemote(await this.remoteOf(t.repo));
          if (remote) {
            open.set(`${remote.workspace}/${remote.repo}`, remote);
            let pr = null, asked = false;
            if (bb) { try { pr = await bb.pr(remote, t.branch); asked = true; } catch (e) { fail("Bitbucket")(e); } }
            if (pr) prs.push({ ...t, host: "bitbucket", ...pr });
            // Not asked (no session, or the call failed): keep what the last check found for this branch.
            else if (!asked && st.bitbucket.enabled) prs.push(...(prev.prs ?? []).filter((p) => p.host === "bitbucket" && p.repo === t.repo && p.branch === t.branch));
            continue;
          }
          if (!st.github.enabled) continue;
          const r = await exec("gh", ["pr", "view", t.branch, "--json", "number,title,url,state,isDraft,reviewDecision,statusCheckRollup"], { cwd: t.repo, timeout: 20_000 }).catch(() => null);
          if (r?.code !== 0) continue;
          const pr = JSON.parse(r.stdout);
          if (pr.state !== "OPEN") continue;
          prs.push({ ...t, host: "github", number: pr.number, title: pr.title, url: pr.url, draft: pr.isDraft, review: pr.reviewDecision, ...ciState(pr.statusCheckRollup) });
        }
        let reviews = prev.reviews ?? [];
        if (forceReviews || Date.now() - this.reviewsAt >= REVIEWS_EVERY) {
          const kept = (host) => (prev.reviews ?? []).filter((x) => (x.host ?? "github") === host);
          let github = [], bitbucket = [];
          if (st.github.enabled) {
            // Direct requests by default: team requests (review-requested) can flood the list.
            const scope = st.github.reviews === "all" ? "--review-requested=@me" : "user-review-requested:@me";
            const r = await exec("gh", ["search", "prs", scope, "--state=open", "--json", "number,title,url,repository,author", "--limit", "20"], { timeout: 20_000 }).catch(() => null);
            if (r?.code === 0) github = JSON.parse(r.stdout).map((x) => ({ host: "github", number: x.number, title: x.title, url: x.url, repo: x.repository?.nameWithOwner ?? "", author: x.author?.login ?? "" }));
            else { github = kept("github"); fail("GitHub")(r?.stderr?.trim() || "gh search failed"); }
          }
          if (bb) {
            for (const remote of await this.bitbucketRepos(open)) {
              const found = await bb.reviews(remote).catch(fail("Bitbucket"));
              bitbucket.push(...(found ?? kept("bitbucket").filter((x) => x.repo === `${remote.workspace}/${remote.repo}`)).map((x) => ({ host: "bitbucket", ...x })));
            }
          } else if (st.bitbucket.enabled) bitbucket = kept("bitbucket");
          reviews = [...github, ...bitbucket];
          this.reviewsAt = Date.now();
        }
        const next = { prs, reviews };
        if (!same(next, { prs: prev.prs, reviews: prev.reviews })) setShared("cc.github", next);
        this.error = errors.length ? [...new Set(errors)].join(" · ").slice(0, 160) : null;
      } catch (e) {
        this.error = String(e?.message ?? e).slice(0, 120);
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  // The PRs panel's list (shared "cc.prs"): open and draft PRs you wrote, review or follow, on Bitbucket and GitHub
  // (see prs.js). A source or repo that fails keeps what the last check found and shows its error. Forced: the
  // panel's refresh, or `herdr-app do cc-status.prs`.
  prList(cx, forced = false) {
    const st = this.settings;
    if (st.demo || this.prsBusy || !st.prs.enabled || !(st.github.enabled || st.bitbucket.enabled)) return;
    if (!forced && Date.now() - this.prsAt < st.prs.everyMin * 60_000) return;
    this.prsBusy = true;
    this.prsAt = Date.now();
    const prev = shared("cc.prs") ?? {};
    setShared("cc.prs", { ...prev, running: true });
    cx.spawn(async (cx) => {
      const errors = [], items = [];
      try {
        if (st.bitbucket.enabled) {
          const bb = await this.bitbucket().catch((e) => { errors.push(`Bitbucket: ${firstLine(e)}`); return null; });
          // No token: nothing to show (the panel says so). A failed sign-in keeps the last check's.
          if (bb) items.push(...await this.bitbucketPrs(bb, prev, errors));
          else if (errors.length) items.push(...(prev.items ?? []).filter((i) => i.host === "bitbucket"));
        }
        if (st.github.enabled) items.push(...await this.githubPrs(prev, errors));
      } catch (e) {
        errors.push(firstLine(e));
      } finally {
        const list = sortItems(items);
        setShared("cc.prs", { items: list, needs: list.filter(needsYou).length, at: Date.now(), running: false,
          error: errors.length ? [...new Set(errors)].join(" · ").slice(0, 200) : null });
        this.prsBusy = false;
        cx.notify();
      }
    });
  }

  // Bitbucket can't search a workspace for PRs you're on: every open PR of each repo changed in the last REPO_DAYS
  // days, in the workspaces of the repos you've cloned, plus the repos of PRs found before. About one call per repo.
  async bitbucketPrs(bb, prev, errors) {
    const fail = (e) => { errors.push(`Bitbucket: ${firstLine(e)}`); return null; };
    const before = (prev.items ?? []).filter((i) => i.host === "bitbucket");
    const split = (name) => { const [workspace, repo] = name.split("/"); return { workspace, repo }; };
    const repos = new Map(before.map((i) => [i.repo, split(i.repo)]));
    const workspaces = new Set([...(await this.bitbucketRepos(new Map())).map((r) => r.workspace), ...[...repos.values()].map((r) => r.workspace)]);
    for (const ws of workspaces) {
      for (const r of (await bb.activeRepos(ws, Date.now() - REPO_DAYS * 86_400_000).catch(fail)) ?? []) repos.set(`${r.workspace}/${r.repo}`, r);
    }
    const items = [];
    await eachLimit([...repos.entries()], 8, async ([name, r]) => {
      // A repo that's gone (404) has no PRs; one that failed otherwise keeps the last check's.
      const list = await bb.openPrs(r).catch((e) => (e.status === 404 ? [] : fail(e)));
      if (!list) { items.push(...before.filter((i) => i.repo === name)); return; }
      for (const p of list) { const i = bitbucketItem(p, bb.me.uuid, r); if (i) items.push(i); }
    });
    await eachLimit(carryBuilds(items, before), 8, async (i) => {
      const b = i.head ? await bb.builds(split(i.repo), i.head).catch(() => null) : { ci: "none", failed: [] };
      Object.assign(i, b ?? { ci: null, failed: [] });
    });
    return items;
  }

  // GitHub: gh's searches for PRs you wrote, were asked to review, reviewed, or are involved in, then each PR's
  // branch, checks and your latest review.
  async githubPrs(prev, errors) {
    const before = (prev.items ?? []).filter((i) => i.host === "github");
    const search = async (...q) => {
      const r = await exec("gh", ["search", "prs", ...q, "--state=open", "--json", "number,title,url,repository,author,isDraft,updatedAt,commentsCount", "--limit", "30"],
        { timeout: 20_000 }).catch(() => null);
      if (r?.code !== 0) throw new Error(r?.stderr?.trim().split("\n")[0] || "gh search failed");
      return JSON.parse(r.stdout || "[]");
    };
    let items;
    try {
      const [author, requested, reviewed, involved] = await Promise.all([
        search("--author=@me"), search("user-review-requested:@me"), search("--reviewed-by=@me"), search("--involves=@me")]);
      items = githubItems({ author, requested, reviewed, involved });
    } catch (e) {
      errors.push(`GitHub: ${firstLine(e)}`);
      return before;
    }
    this.ghLogin ??= await exec("gh", ["api", "user", "--jq", ".login"], { timeout: 10_000 }).then((r) => (r.code === 0 ? r.stdout.trim() : null)).catch(() => null);
    const old = new Map(before.map((i) => [i.key, i]));
    await eachLimit(items, 6, async (i) => {
      const r = await exec("gh", ["pr", "view", i.url, "--json", "headRefName,headRefOid,reviewDecision,statusCheckRollup,latestReviews"], { timeout: 20_000 }).catch(() => null);
      if (r?.code !== 0) {
        const o = old.get(i.key);
        if (o) Object.assign(i, { branch: o.branch, head: o.head, review: o.review, ci: o.ci, failed: o.failed ?? [], yours: i.yours ? o.yours ?? i.yours : null });
        return;
      }
      const v = JSON.parse(r.stdout);
      Object.assign(i, { branch: v.headRefName ?? "", head: v.headRefOid ?? "", review: v.reviewDecision ?? "", ...ciState(v.statusCheckRollup) });
      if (i.yours) i.yours = githubYours(v.latestReviews, this.ghLogin) ?? i.yours;
    });
    return items;
  }

  // Reads a blocked agent's screen when it blocks, and again when it changes while blocked (its seq), for the Inbox:
  // a snippet for every agent ("cc.snippets") and, for Claude Code, the dialog it shows ("cc.asks", see asks.js).
  // Drops agents that moved on.
  syncSnippets(cx) {
    const blocked = agents().filter((a) => a.status === "blocked");
    const here = new Set(blocked.map((a) => a.address));
    const keep = (key) => {
      const stored = shared(key) ?? {}, kept = Object.fromEntries(Object.entries(stored).filter(([k]) => here.has(k)));
      if (!same(kept, stored)) setShared(key, kept);
    };
    keep("cc.snippets");
    keep("cc.asks");
    for (const k of [...this.screenSeq.keys()]) if (!here.has(k)) this.screenSeq.delete(k);
    for (const a of blocked) {
      if (this.screenSeq.get(a.address) === a.seq || this.reading.has(a.address)) continue;
      this.screenSeq.set(a.address, a.seq);
      this.reading.add(a.address);
      cx.spawn(async () => {
        try { await this.readScreen(a); } finally { this.reading.delete(a.address); }
      });
    }
  }

  // The dialog on an agent's screen (null for none, or for agents other than Claude Code); published unless told not to.
  async readScreen(a, publish = true) {
    const r = await hc(["read", a.address, "--lines", "0"]).catch(() => null);
    if (r?.code !== 0) return undefined;
    const d = a.app === "claude-code" ? parseDialog(r.stdout) : null;
    if (publish) {
      setShared("cc.snippets", { ...(shared("cc.snippets") ?? {}), [a.address]: snippet(r.stdout) });
      this.publishAsk(a.address, d);
    }
    return d;
  }

  publishAsk(address, d, extra = {}) {
    const asks = { ...(shared("cc.asks") ?? {}) };
    if (d) asks[address] = { ...d, id: dialogId(d), state: "open", error: null, ...extra };
    else delete asks[address];
    if (!same(asks, shared("cc.asks"))) setShared("cc.asks", asks);
  }

  sleep(ms) { return new Promise((r) => this.cx.timer.after(ms, () => r())); }

  // An answer clicked in the Inbox ("cc.asks.answer": { address, id, option | checked | nav, at }). Keys are pressed
  // only if the agent still shows that same dialog: the screen is read again first, and a different one is shown
  // instead of answered. Delivered when the dialog goes or the next one of a set shows; else the card says so.
  async answerAsk(answer) {
    // The regular reads leave this agent alone meanwhile, so they don't show the card as open again mid-answer.
    if (this.reading.has(answer.address)) return;
    this.reading.add(answer.address);
    try { await this.deliver(answer); } finally { this.reading.delete(answer.address); }
  }

  async deliver({ address, id, option, checked, nav }) {
    const now = () => agents().find((x) => x.address === address);
    const a = now();
    if (!a || a.status !== "blocked" || a.app !== "claude-code") { this.publishAsk(address, null); return; }
    const d = await this.readScreen(a);
    if (!d || dialogId(d) !== id) return;
    const plan = answerPlan(d, { option, checked, nav });
    if (!plan) return;
    this.publishAsk(address, d, { state: "sending" });
    const r = await hc(["keys", address, ...plan.keys]).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
    if (r.code !== 0) { this.publishAsk(address, d, { state: "failed", error: `Couldn't press the keys: ${(r.stderr || r.stdout || "").trim().slice(0, 120)}` }); return; }
    for (let waited = 0; waited < (nav ? 1500 : 8000); waited += 150) {
      await this.sleep(150);
      const b = now();
      if (!b || b.status !== "blocked") { this.publishAsk(address, null); return; }
      const next = await this.readScreen(b, false);
      if (next !== undefined && dialogId(next) !== id) { await this.readScreen(b); this.screenSeq.set(address, b.seq); return; }
    }
    // Back on the first question or Next on the last changes nothing: the card simply stays.
    if (nav) this.publishAsk(address, d);
    else this.publishAsk(address, d, { state: "failed", error: "Not delivered: the agent didn't react. Answer it in the terminal." });
  }

  hint() {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  commands` : "commands";
  }

  render(cx) {
    if (this.card) return this.systemCard(theme());
    this.syncSnippets(cx);
    this.syncRequests(cx);
    const t = theme();
    const space = spaces().find((s) => s.active);
    const list = agents();
    const needs = list.filter((a) => a.status === "blocked").length;
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);
    const prLabel = this.settings.bitbucket.enabled ? "PRs" : "GitHub";
    const sync = this.error ? `${prLabel}: ${this.error}` : this.busy ? `${prLabel}: checking…` : this.lastRun ? `${prLabel} ${ago(this.lastRun)}` : prLabel;
    const jira = shared("cc.jira") ?? {};
    const jiraSync = jira.running ? "Jira: checking…" : jira.notConnected ? "Jira: not connected" : jira.error ? "Jira: failed" : jira.at ? `Jira ${ago(jira.at)}` : "Jira";
    const sl = shared("cc.slack") ?? {};
    const asks = (sl.items ?? []).filter((i) => i.kind === "ask" && !i.ticked).length;
    const slSync = sl.running ? "Slack: sweeping…" : sl.notConnected ? "Slack: not connected" : sl.error ? "Slack: failed" : sl.lastAt ? `Slack ${ago(sl.lastAt)}` : "Slack";
    const st = this.settings, pr = this.prChip(t, space), sys = this.systemPill(t);
    return h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer"))
      .when(Boolean(space?.branch), (el) => el.child(label("branch", space.branch)))
      .when(Boolean(pr), (el) => el.child(pr))
      .child(h_flex().gap(6).items_center().child(div().size(6).rounded(3).bg(t.dim)).child(`${list.length} agents`)
        .when(needs > 0, (el) => el.child(div().text_color(t.blocked).child(`· ${needs} needs you`))))
      .child(div().flex_1())
      .when(Boolean(sys), (el) => el.child(sys))
      .when(st.slack.enabled && asks > 0, (el) => el.child(h_flex().id("cc-slack-asks").gap(4).cursor_pointer()
        .on_click(() => { run("layout.select", { stack: "panel-body", child: "inbox" }); run("layout.show", { id: "panel" }); setShared("cc.inbox.filter", "slack"); })
        .child(div().font_semibold().text_color(t.blocked).child(String(asks))).child("Slack to do")))
      .when(st.slack.enabled, (el) => el.child(div().id("cc-slack-sync").text_color(sl.error || sl.notConnected ? t.blocked : t.dim).hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.slack(cx, true); cx.notify(); }).child(slSync)))
      .when(st.jira.enabled, (el) => el.child(div().id("cc-jira-sync").text_color(jira.error || jira.notConnected ? t.blocked : t.dim).hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.jira(cx, true); cx.notify(); }).child(jiraSync)))
      .when(st.github.enabled || st.bitbucket.enabled, (el) => el.child(div().id("cc-sync").text_color(this.error ? t.blocked : t.dim).hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.refresh(cx, true); cx.notify(); }).child(sync)))
      .child(div().id("cc-settings").text_color(this.settingsError ? t.blocked : t.dim).hover((s) => s.text_color(t.foreground))
        .on_click(() => openOverlay({ mod: "cc-settings", kind: "dialog", width: 640, height: 0.85 }))
        .child(this.settingsError ? "Settings: file has an error" : "Settings"))
      .child(div().id("palette").text_color(t.dim).on_click(() => run("app.palette")).child(this.hint()));
  }
}
