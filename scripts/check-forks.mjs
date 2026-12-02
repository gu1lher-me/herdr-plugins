#!/usr/bin/env node
// Says which of our copies of Herdr's own mods (forks.json) are behind the Herdr installed here.
// Herdr lists a fingerprint for each file of each shipped mod in <app>/installed.json; forks.json keeps
// the fingerprints of the version each copy was last brought up to date with.
//   node scripts/check-forks.mjs                 list the copies whose Herdr original changed (exit 1 if any)
//   node scripts/check-forks.mjs --sync <name>   after merging Herdr's changes into a copy: record the
//                                                installed version as the one it's up to date with (or: all)

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const FORKS = join(repo, "forks.json");
const app = process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app");

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

function herdrVersion() {
  try { return execFileSync("herdr-app", ["--version"], { encoding: "utf8" }).trim().split(/\s+/).pop(); } catch { return null; }
}

// What each copy is missing: [{ name, upstream, since, files: [changed or new file names], never }].
// Null when Herdr's installed.json isn't there (Herdr not installed or not started yet).
export function staleForks() {
  const installed = join(app, "installed.json");
  if (!existsSync(installed)) return null;
  const shipped = readJson(installed), forks = readJson(FORKS);
  const out = [];
  for (const [name, f] of Object.entries(forks)) {
    const now = shipped[f.upstream] ?? {};
    if (!f.files) { out.push({ name, upstream: f.upstream, since: f.herdr, files: [], never: true }); continue; }
    const names = [...new Set([...Object.keys(now), ...Object.keys(f.files)])].sort();
    const changed = names.filter((n) => now[n] !== f.files[n]);
    if (changed.length) out.push({ name, upstream: f.upstream, since: f.herdr, files: changed, never: false });
  }
  return out;
}

export function describe(s) {
  const what = s.never ? `copied from Herdr ${s.since ?? "(unknown version)"} and never brought up to date`
    : `Herdr changed ${s.files.join(", ")} since ${s.since ?? "the last sync"}`;
  return `${s.name} (from Herdr's ${s.upstream}): ${what}. Compare ~/.config/herdr-app/mods/${s.upstream}/ with mods/${s.name}/, `
    + `merge what you want, then run: node scripts/check-forks.mjs --sync ${s.name}`;
}

function sync(names) {
  const forks = readJson(FORKS), shipped = readJson(join(app, "installed.json"));
  const list = names.length === 0 || names.includes("all") ? Object.keys(forks) : names;
  const version = herdrVersion();
  for (const n of list) {
    const f = forks[n];
    if (!f) throw new Error(`${n} isn't in forks.json`);
    if (!shipped[f.upstream]) throw new Error(`Herdr has no mod called ${f.upstream} installed`);
    forks[n] = { ...f, herdr: version ?? f.herdr, files: shipped[f.upstream] };
  }
  writeFileSync(FORKS, JSON.stringify(forks, null, 2) + "\n");
  console.log(`Recorded as up to date with Herdr ${version ?? "(version unknown)"}: ${list.join(", ")}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  if (args[0] === "--sync") {
    try { sync(args.slice(1)); } catch (e) { console.error(e.message); process.exit(2); }
  } else {
    const stale = staleForks();
    if (!stale) { console.log(`No ${join(app, "installed.json")}: start Herdr once, then check again.`); process.exit(0); }
    for (const s of stale) console.log(describe(s));
    if (!stale.length) console.log("All copies of Herdr's mods are up to date.");
    process.exit(stale.length ? 1 : 0);
  }
}
