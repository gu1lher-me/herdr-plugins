// Which Claude Code session runs in each terminal, the model its last reply used, and which sessions a restart
// stopped. Pure, runnable in Node (tests/sessions.test.mjs).
// The chain, found without hooks: `hc get <terminal> --json` gives the program in front and its process id;
// Claude Code keeps ~/.claude/sessions/<pid>.json with that process's session id and folder; the session's
// transcript is ~/.claude/projects/<folder, dashed>/<id>.jsonl, and each reply in it names its model.
// isClaude, parseSession, projectDir, candidates, nextSnapshot, canSend, shellQuote and resumeLine are adapted from
// dg-session-restore's restore.js in https://github.com/dobraga/herdr-mods (Apache License 2.0); see NOTICE.

/** True when the program in front of an `hc get` result is Claude Code (its process title is its version). */
export function isClaude(info) {
  const fg = info?.foreground;
  if (!fg || fg.pid === info.pid) return false;
  const a0 = Array.isArray(fg.argv) && typeof fg.argv[0] === "string" ? fg.argv[0] : "";
  return fg.name === "claude" || a0.split("/").pop() === "claude";
}

/** ~/.claude/sessions/<pid>.json → { sessionId, cwd }, or null. */
export function parseSession(text) {
  let o;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o.sessionId !== "string" || !o.sessionId) return null;
  return { sessionId: o.sessionId, cwd: typeof o.cwd === "string" && o.cwd ? o.cwd : null };
}

/** The folder name Claude Code files a session's transcript under: the launch folder with every other character a dash. */
export function projectDir(cwd) {
  return String(cwd).replace(/[^A-Za-z0-9]/g, "-");
}

/**
 * The model of the last reply in a transcript's text (whole or its end; a cut first line is skipped).
 * Sub-agent replies and Claude Code's own `<synthetic>` messages don't count. Null when there's none yet.
 */
export function lastModel(text) {
  const lines = String(text ?? "").split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!l.includes('"assistant"') || !l.includes('"model"')) continue;
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    const m = e?.message?.model;
    if (e?.type === "assistant" && !e.isSidechain && typeof m === "string" && m && !m.startsWith("<")) return m;
  }
  return null;
}

/**
 * A model id as people say it: claude-opus-5-5 → "Opus 5.5", claude-sonnet-4-5-20250929 → "Sonnet 4.5",
 * claude-opus-4-20250514 → "Opus 4", claude-3-5-sonnet-20241022 → "Sonnet 3.5". Anything else stays as it is.
 */
export function modelLabel(id) {
  if (!id) return null;
  const s = String(id).replace(/\[.*\]$/, "");
  const cap = (w) => w[0].toUpperCase() + w.slice(1);
  let m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(s);
  if (m) return `${cap(m[1])} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
  m = /^claude-(\d+)(?:-(\d{1,2}))?-([a-z]+)(?:-\d{8})?$/.exec(s);
  if (m) return `${cap(m[3])} ${m[1]}${m[2] ? `.${m[2]}` : ""}`;
  return s;
}

// ---- session restore ----
// Herdr keeps terminals across a reboot or a restart of herdr-core, but each comes back as a shell in its last
// folder: the Claude Code that ran there is gone. The snapshot remembers, per terminal, the session it ran and
// the shell it ran in ({ version: 1, sessions: { [address]: { sessionId, cwd, shellPid, bootId, where, savedAt } } }),
// so a shell that's new (another process, or another boot) and idle where Claude ran is a stopped session.

const CLAUDE_AGENTS = ["claude", "claude-code"];

/** Terminals to look at: every one in the snapshot, plus the live local Claude ones (from `hc ls --all --json`). */
export function candidates(rows, snapshot) {
  const out = new Set(Object.keys(snapshot?.sessions ?? {}));
  for (const r of rows ?? []) if (r.state === "live" && !String(r.address).includes("/") && CLAUDE_AGENTS.includes(r.agent)) out.add(r.address);
  return [...out].sort();
}

/**
 * One look. prev: the last snapshot or null; rows: `hc ls --all --json` terminals; gets: `hc get` per address;
 * sessions: parsed sessions files by Claude pid. Returns the next snapshot and the stopped sessions.
 * A terminal that's gone or finished is forgotten; one in any other state than live is kept as it was.
 */
export function nextSnapshot(prev, { rows, gets, sessions }, bootId, now) {
  const old = prev?.sessions ?? {};
  const byAddr = new Map((rows ?? []).map((r) => [r.address, r]));
  const out = {}, lost = [];
  for (const addr of candidates(rows, prev)) {
    const p = old[addr], row = byAddr.get(addr);
    if (!row || row.state === "finished") continue;
    const info = gets?.[addr];
    if (row.state !== "live" || !info) { if (p) out[addr] = p; continue; }
    if (CLAUDE_AGENTS.includes(row.agent) && isClaude(info)) {
      const s = sessions?.[String(info.foreground.pid)];
      // Only terminals Herdr placed in a space come back after a restart.
      if (!s?.sessionId || !info.labels?.["herdr.space"]) { if (p) out[addr] = p; continue; }
      const e = { sessionId: s.sessionId, cwd: s.cwd || row.cwd || null, shellPid: info.pid, bootId: bootId ?? null,
        where: info.labels?.where || row.where || null, savedAt: now };
      if (p && ["sessionId", "cwd", "shellPid", "bootId", "where"].every((k) => p[k] === e[k])) e.savedAt = p.savedAt;
      out[addr] = e;
      continue;
    }
    if (!p) continue;
    const newBoot = bootId != null && p.bootId != null && bootId !== p.bootId;
    // Same boot, same shell, Claude gone: you quit it. Never offer that one back.
    if (!newBoot && info.pid === p.shellPid) continue;
    out[addr] = p;
    if (info.foreground?.pid === info.pid) lost.push({ address: addr, sessionId: p.sessionId, cwd: p.cwd, where: p.where });
  }
  return { snapshot: { version: 1, sessions: out }, lost };
}

/** An `hc get` result safe to type into: live, with its shell in front (nothing else running). */
export function canSend(info) {
  return Boolean(info && info.state === "live" && info.foreground && info.foreground.pid === info.pid);
}

export function shellQuote(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

/** What to type into the restored shell; argv is how Herdr starts Claude Code (its known agent), ["claude"] by default. */
export function resumeLine({ cwd, sessionId }, argv = ["claude"]) {
  const word = (w) => (/^[A-Za-z0-9._\/=:@%+-]+$/.test(w) ? w : shellQuote(w));
  return `cd ${shellQuote(cwd)} && command ${argv.map(word).join(" ")} --resume ${word(sessionId)}`;
}
