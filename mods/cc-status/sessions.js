// Which Claude Code session runs in each terminal, and the model its last reply used. Pure, runnable in Node.
// The chain, found without hooks (as dobraga/herdr-mods' dg-session-restore does): `hc get <terminal> --json`
// gives the program in front and its process id; Claude Code keeps ~/.claude/sessions/<pid>.json with that
// process's session id and folder; the session's transcript is ~/.claude/projects/<folder, dashed>/<id>.jsonl,
// and each reply in it names its model.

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
