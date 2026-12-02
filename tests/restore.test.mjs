// node --test tests/
// Adapted from dg-session-restore's tests in https://github.com/dobraga/herdr-mods (Apache License 2.0); see NOTICE.
import { test } from "node:test";
import assert from "node:assert/strict";
import { candidates, nextSnapshot, canSend, shellQuote, resumeLine, parseSession } from "../mods/cc-status/sessions.js";

const SID = "11111111-2222-3333-4444-555555555555";
const FG = 9001; // Claude's pid
const SH = 4000; // the shell's pid
const CWD = "/Users/u/src/proj";

const row = (o = {}) => ({ address: "tAAA", agent: "claude-code", cwd: CWD, state: "live", status: "done", turn: 1, where: "proj / 1", ...o });
const get = (o = {}) => ({
  address: "tAAA", cwd: CWD, pid: SH, state: "live", keep: true,
  foreground: { argv: ["claude"], cwd: CWD, name: "2.1.333", pid: FG },
  labels: { "herdr.space": "spX", "herdr.tab": "tbX", where: "proj / 1" },
  ...o,
});
const idle = (pid = SH) => get({ pid, foreground: { argv: ["-zsh"], cwd: CWD, name: "zsh", pid } });
const sess = { [String(FG)]: { sessionId: SID, cwd: CWD } };
const tick = (prev, r, g, s, boot, now = 1) => nextSnapshot(prev, { rows: [r], gets: { tAAA: g }, sessions: s }, boot, now);
const rec = () => tick(null, row(), get(), sess, "boot1", 10).snapshot;

test("records a Claude terminal", () => {
  const { snapshot, lost } = tick(null, row(), get(), sess, "boot1", 10);
  assert.deepEqual(lost, []);
  assert.deepEqual(snapshot, {
    version: 1,
    sessions: { tAAA: { sessionId: SID, cwd: CWD, shellPid: SH, bootId: "boot1", where: "proj / 1", savedAt: 10 } },
  });
});

test("an unchanged entry keeps savedAt, so the file isn't rewritten", () => {
  const a = rec();
  assert.deepEqual(tick(a, row(), get(), sess, "boot1", 99).snapshot, a);
});

test("reboot: another boot, an idle shell at the same address: stopped", () => {
  const { snapshot, lost } = tick(rec(), row({ agent: "zsh" }), idle(SH + 1), {}, "boot2");
  assert.deepEqual(lost, [{ address: "tAAA", sessionId: SID, cwd: CWD, where: "proj / 1" }]);
  assert.ok(snapshot.sessions.tAAA);
});

test("herdr-core restart: same boot, a new shell, idle: stopped", () => {
  assert.equal(tick(rec(), row(), idle(5555), {}, "boot1").lost.length, 1);
});

test("resumed: Claude runs again, the entry follows it and nothing is stopped", () => {
  const g = get({ pid: 5555, foreground: { argv: ["claude"], cwd: CWD, name: "2.1.333", pid: 9002 } });
  const { snapshot, lost } = tick(rec(), row(), g, { 9002: { sessionId: "new-id", cwd: CWD } }, "boot2", 50);
  assert.deepEqual(lost, []);
  assert.deepEqual(snapshot.sessions.tAAA, { sessionId: "new-id", cwd: CWD, shellPid: 5555, bootId: "boot2", where: "proj / 1", savedAt: 50 });
});

test("you quit Claude (same boot, same shell): forgotten, never offered", () => {
  const { snapshot, lost } = tick(rec(), row(), idle(), {}, "boot1");
  assert.deepEqual(snapshot.sessions, {});
  assert.deepEqual(lost, []);
});

test("another boot with the same shell pid: stopped", () => {
  assert.equal(tick(rec(), row(), idle(SH), {}, "boot2").lost.length, 1);
});

test("a terminal that finished or is gone: forgotten", () => {
  const a = rec();
  assert.deepEqual(tick(a, row({ state: "finished" }), idle(), {}, "boot2").snapshot.sessions, {});
  const r = nextSnapshot(a, { rows: [], gets: {}, sessions: {} }, "boot2", 1);
  assert.deepEqual(r, { snapshot: { version: 1, sessions: {} }, lost: [] });
});

test("a terminal in another state, or one hc get couldn't read: kept as it was, not stopped", () => {
  const a = rec();
  for (const state of ["restarting", "pending"]) assert.deepEqual(tick(a, row({ state }), idle(SH + 1), {}, "boot2"), { snapshot: a, lost: [] });
  assert.deepEqual(nextSnapshot(a, { rows: [row()], gets: {}, sessions: {} }, "boot2", 1), { snapshot: a, lost: [] });
});

test("a new shell busy with another program: kept, not stopped (never typed into)", () => {
  const g = get({ pid: 5555, foreground: { argv: ["vim"], cwd: CWD, name: "vim", pid: 7777 } });
  const { snapshot, lost } = tick(rec(), row({ agent: "zsh" }), g, {}, "boot2");
  assert.deepEqual(lost, []);
  assert.ok(snapshot.sessions.tAAA);
});

test("Claude without a sessions file, outside a Herdr space, or not reported as Claude: not recorded", () => {
  assert.deepEqual(tick(null, row(), get(), {}, "b").snapshot.sessions, {});
  assert.deepEqual(tick(null, row(), get(), { [String(FG)]: parseSession("{}") }, "b").snapshot.sessions, {});
  assert.deepEqual(tick(null, row(), get({ labels: { where: "x" } }), sess, "b").snapshot.sessions, {});
  assert.deepEqual(tick(null, row({ agent: "zsh" }), get(), sess, "b").snapshot.sessions, {});
  const node = get({ foreground: { argv: ["node", "host.js"], cwd: CWD, name: "node", pid: FG } });
  assert.deepEqual(tick(null, row(), node, sess, "b").snapshot.sessions, {});
});

test("where and cwd fall back to hc ls", () => {
  const g = get({ labels: { "herdr.space": "spX" } });
  const e = tick(null, row({ cwd: "/live" }), g, { [String(FG)]: { sessionId: SID, cwd: null } }, "b").snapshot.sessions.tAAA;
  assert.equal(e.where, "proj / 1");
  assert.equal(e.cwd, "/live");
});

test("an unknown boot id (then or now) decides on the shell pid alone", () => {
  const unknown = tick(null, row(), get(), sess, null).snapshot;
  assert.equal(unknown.sessions.tAAA.bootId, null);
  assert.deepEqual(tick(unknown, row(), idle(SH), {}, "boot2").lost, []);
  assert.equal(tick(unknown, row(), idle(SH + 1), {}, "boot2").lost.length, 1);
  assert.deepEqual(tick(rec(), row(), idle(SH), {}, null).lost, []);
  assert.equal(tick(rec(), row(), idle(SH + 1), {}, null).lost.length, 1);
});

test("candidates: the snapshot's terminals and the live local Claude ones", () => {
  const rows = [row(), row({ address: "tB" }), row({ address: "tC", agent: "zsh" }), row({ address: "tD", state: "finished" }), row({ address: "vps/t1" })];
  assert.deepEqual(candidates(rows, null), ["tAAA", "tB"]);
  assert.deepEqual(candidates([], { sessions: { tX: {} } }), ["tX"]);
});

test("canSend: only an idle live shell", () => {
  assert.equal(canSend(idle()), true);
  assert.equal(canSend(get()), false);
  assert.equal(canSend({ ...idle(), state: "finished" }), false);
  assert.equal(canSend({ ...idle(), foreground: null }), false);
  assert.equal(canSend(null), false);
});

test("shellQuote and resumeLine", () => {
  assert.equal(shellQuote("it's"), "'it'\\''s'");
  assert.equal(resumeLine({ cwd: "/a b", sessionId: SID }), `cd '/a b' && command claude --resume ${SID}`);
  assert.equal(resumeLine({ cwd: "/a'b", sessionId: "x" }), "cd '/a'\\''b' && command claude --resume x");
  assert.equal(resumeLine({ cwd: "/p", sessionId: "x" }, ["/opt/bin/claude", "--model", "opus 5"]), "cd '/p' && command /opt/bin/claude --model 'opus 5' --resume x");
  assert.equal(resumeLine({ cwd: "/p", sessionId: "x; rm -rf ~" }), "cd '/p' && command claude --resume 'x; rm -rf ~'");
});
