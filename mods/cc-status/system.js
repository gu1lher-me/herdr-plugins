// This Mac's CPU, memory, disk and network, for the status bar's System pill and its card. Parsers are pure and
// readers take Herdr's `exec`, so all of it runs in Node (tests/system.test.mjs).
// Adapted from dg-status-bar's sysstats.js in https://github.com/dobraga/herdr-mods (Apache License 2.0); see NOTICE.
// Kept: the macOS readers (top, vm_stat, sysctl, df, netstat, ps, uptime). Left out: Linux, GPU, battery, media,
// folder sizes and Herdr's own memory.

export const clampPct = (v) => Math.max(0, Math.min(100, Math.round(v)));

export function fmtRate(bytesPerSec) {
  const n = Math.max(0, bytesPerSec || 0);
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}G`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

export function fmtBytes(b) {
  const n = Math.max(0, b || 0);
  if (n >= 2 ** 40) return `${(n / 2 ** 40).toFixed(1)} TB`;
  if (n >= 2 ** 30) return `${(n / 2 ** 30).toFixed(1)} GB`;
  if (n >= 2 ** 20) return `${Math.round(n / 2 ** 20)} MB`;
  return `${Math.round(n / 1024)} KB`;
}

/** `top -l 2 -n 0 -s 1`: CPU in use, from the second sample (the first counts since boot). */
export function parseTopCpu(text) {
  const lines = String(text ?? "").split("\n").filter((l) => l.startsWith("CPU usage:"));
  const m = /([\d.]+)%\s*idle/.exec(lines.at(-1) ?? "");
  return m ? clampPct(100 - Number(m[1])) : null;
}

/** `vm_stat`: memory in use (active, wired and compressed pages), in bytes. */
export function parseVmStatBytes(text) {
  const page = Number(/page size of (\d+) bytes/.exec(text ?? "")?.[1] ?? 16384);
  const n = (k) => Number(new RegExp(`${k}:\\s+(\\d+)`).exec(text ?? "")?.[1] ?? 0);
  return (n("Pages active") + n("Pages wired down") + n("Pages occupied by compressor")) * page;
}

/** `netstat -ib`: bytes in and out since boot over every interface but loopback. */
export function parseNetstatIb(text) {
  let rx = 0, tx = 0;
  const lines = String(text ?? "").trim().split("\n");
  const head = lines[0]?.trim().split(/\s+/) ?? [];
  const ib = head.indexOf("Ibytes"), ob = head.indexOf("Obytes");
  if (ib < 0 || ob < 0) return null;
  for (const l of lines.slice(1)) {
    const f = l.trim().split(/\s+/);
    if (!f[2]?.startsWith("<Link#") || f[0].startsWith("lo")) continue;
    // The address column is empty on some interfaces, which moves the byte columns left by one.
    const shift = f.length < head.length ? head.length - f.length : 0;
    rx += Number(f[ib - shift]) || 0;
    tx += Number(f[ob - shift]) || 0;
  }
  return { rx, tx };
}

/** `df -k <volume>`: { used, total } in bytes. */
export function parseDf(text) {
  const f = String(text ?? "").trim().split("\n").at(-1)?.trim().split(/\s+/) ?? [];
  const used = Number(f[2]) * 1024, avail = Number(f[3]) * 1024;
  return used >= 0 && avail >= 0 && used + avail > 0 ? { used, total: used + avail } : null;
}

/** `sysctl -n vm.swapusage`: { used, total } in bytes. */
export function parseSwap(text) {
  const m = /total = ([\d.]+)([MG]).*used = ([\d.]+)([MG])/.exec(text ?? "");
  if (!m) return null;
  const u = { M: 2 ** 20, G: 2 ** 30 };
  return { total: Number(m[1]) * u[m[2]], used: Number(m[3]) * u[m[4]] };
}

/** `uptime`: the 1, 5 and 15 minute load averages. */
export function parseLoad(text) {
  const m = /load averages?:\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)/.exec(text ?? "");
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** `ps -Aceo pid,pcpu,rss,comm` → the five busiest by CPU and by memory. */
export function topProcs(text, n = 5) {
  const procs = [];
  for (const l of String(text ?? "").split("\n").slice(1)) {
    const m = /^\s*(\d+)\s+([\d.]+)\s+(\d+)\s+(.+?)\s*$/.exec(l);
    if (m) procs.push({ pid: Number(m[1]), cpu: Number(m[2]), bytes: Number(m[3]) * 1024, name: m[4].split("/").pop() });
  }
  return { cpu: [...procs].sort((a, b) => b.cpu - a.cpu).slice(0, n), mem: [...procs].sort((a, b) => b.bytes - a.bytes).slice(0, n) };
}

export const HISTORY = 60;

/** Adds a reading to the history the card draws (the last HISTORY readings of each). */
export function pushHistory(h, s) {
  const add = (k, v) => [...(h?.[k] ?? []), v ?? 0].slice(-HISTORY);
  return { cpu: add("cpu", s.cpu), mem: add("mem", s.mem), down: add("down", s.down), up: add("up", s.up) };
}

async function out(exec, cmd, args, timeout = 6000) {
  try { const r = await exec(cmd, args, { timeout }); return r.code === 0 ? r.stdout : null; } catch { return null; }
}

const volume = (exec) => out(exec, "df", ["-k", "/System/Volumes/Data"]).then((o) => o ?? out(exec, "df", ["-k", "/"]));

/**
 * One reading: { at, cpu, mem, memUsed, memTotal, disk, diskUsed, diskTotal, down, up, net } (percentages 0-100,
 * bytes, bytes per second). `prev` (the last reading, or null) gives the network rate.
 */
export async function readStats(exec, prev) {
  const [top, vm, memsize, df, ns] = await Promise.all([
    out(exec, "top", ["-l", "2", "-n", "0", "-s", "1"]), out(exec, "vm_stat", []), out(exec, "sysctl", ["-n", "hw.memsize"]),
    volume(exec), out(exec, "netstat", ["-ib"]),
  ]);
  const at = Date.now(), memTotal = Number(memsize) || null, memUsed = vm ? parseVmStatBytes(vm) : null;
  const disk = parseDf(df), net = parseNetstatIb(ns);
  const dt = prev?.net && net ? (at - prev.at) / 1000 : 0;
  return {
    at, cpu: parseTopCpu(top), mem: memTotal && memUsed != null ? clampPct((memUsed / memTotal) * 100) : null, memUsed, memTotal,
    disk: disk ? clampPct((disk.used / disk.total) * 100) : null, diskUsed: disk?.used ?? null, diskTotal: disk?.total ?? null,
    down: dt > 0 ? Math.max(0, (net.rx - prev.net.rx) / dt) : 0, up: dt > 0 ? Math.max(0, (net.tx - prev.net.tx) / dt) : 0,
    net: net ?? prev?.net ?? null,
  };
}

/** What only the open card shows: the busiest processes, swap, cores and load. */
export async function readDetail(exec) {
  const [ps, swap, cores, up] = await Promise.all([
    out(exec, "ps", ["-Aceo", "pid,pcpu,rss,comm"]), out(exec, "sysctl", ["-n", "vm.swapusage"]),
    out(exec, "sysctl", ["-n", "hw.ncpu"]), out(exec, "uptime", []),
  ]);
  return { at: Date.now(), procs: topProcs(ps), swap: parseSwap(swap), cores: Number(cores) || null, load: parseLoad(up) };
}
