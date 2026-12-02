// node --test tests/
// Fixtures in tests/fixtures/mac/ are real macOS output (netstat with made-up hardware and IP addresses).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTopCpu, parseVmStatBytes, parseNetstatIb, parseDf, parseSwap, parseLoad, topProcs, fmtRate, fmtBytes,
  pushHistory, HISTORY, readStats } from "../mods/cc-status/system.js";

const fx = (f) => readFileSync(new URL(`./fixtures/mac/${f}`, import.meta.url), "utf8");

test("top: CPU in use from the second sample, not the first (since boot)", () => {
  assert.equal(parseTopCpu(fx("top.txt")), 16); // 83.52% idle
  assert.equal(parseTopCpu("nothing"), null);
});

test("vm_stat: active + wired + compressed pages, at its page size", () => {
  assert.equal(parseVmStatBytes(fx("vm_stat.txt")), (425801 + 265699 + 390119) * 16384);
});

test("netstat -ib: every interface's own row once, loopback and address rows skipped", () => {
  assert.deepEqual(parseNetstatIb(fx("netstat.txt")), { rx: 23283190251, tx: 3558838887 });
  assert.equal(parseNetstatIb("no header"), null);
});

test("df, swap and load", () => {
  assert.deepEqual(parseDf(fx("df.txt")), { used: 111357556 * 1024, total: (111357556 + 833210812) * 1024 });
  assert.deepEqual(parseSwap(fx("swapusage.txt")), { total: 1024 * 2 ** 20, used: 6 * 2 ** 20 });
  assert.deepEqual(parseLoad(fx("uptime.txt")), [5.19, 3.67, 2.8]);
  assert.equal(parseDf(""), null);
});

test("ps: the busiest by CPU and by memory", () => {
  const ps = "  PID  %CPU    RSS COMM\n  10  50.0  1000 claude\n  11   1.0  9000 Herdr\n  12  20.5   500 /usr/bin/node\n";
  const t = topProcs(ps, 2);
  assert.deepEqual(t.cpu.map((p) => [p.name, p.cpu]), [["claude", 50], ["node", 20.5]]);
  assert.deepEqual(t.mem.map((p) => [p.name, p.bytes]), [["Herdr", 9000 * 1024], ["claude", 1000 * 1024]]);
});

test("formatting", () => {
  assert.equal(fmtRate(0), "0");
  assert.equal(fmtRate(33400), "33.4K");
  assert.equal(fmtRate(2.5e6), "2.5M");
  assert.equal(fmtBytes(24 * 2 ** 30), "24.0 GB");
  assert.equal(fmtBytes(300 * 2 ** 20), "300 MB");
});

test("history keeps the last readings", () => {
  let h = null;
  for (let i = 0; i < HISTORY + 5; i++) h = pushHistory(h, { cpu: i, mem: 1, down: 2, up: 3 });
  assert.equal(h.cpu.length, HISTORY);
  assert.equal(h.cpu.at(-1), HISTORY + 4);
  assert.deepEqual(pushHistory(null, { cpu: null }).cpu, [0]);
});

test("readStats: percentages, and the network rate from the previous reading", async () => {
  const outputs = { top: fx("top.txt"), vm_stat: fx("vm_stat.txt"), sysctl: "25769803776\n", df: fx("df.txt"), netstat: fx("netstat.txt") };
  const exec = async (cmd) => ({ code: 0, stdout: outputs[cmd] ?? "" });
  const first = await readStats(exec, null);
  assert.equal(first.cpu, 16);
  assert.equal(first.mem, Math.round(((425801 + 265699 + 390119) * 16384 / 25769803776) * 100));
  assert.equal(first.disk, 12);
  assert.equal(first.down, 0); // nothing to compare with yet
  const prev = { ...first, at: first.at - 2000, net: { rx: first.net.rx - 4000, tx: first.net.tx - 1000 } };
  const second = await readStats(exec, prev);
  assert.ok(Math.abs(second.down - 2000) < 50, `down ${second.down}`);
  assert.ok(Math.abs(second.up - 500) < 20, `up ${second.up}`);
});

test("readStats: a failing command leaves that value empty, not an error", async () => {
  const s = await readStats(async () => ({ code: 1, stdout: "" }), null);
  assert.deepEqual([s.cpu, s.mem, s.disk, s.net], [null, null, null, null]);
});
