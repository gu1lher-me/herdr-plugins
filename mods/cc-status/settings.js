// Command Center settings: ~/.config/herdr-app/command-center.json. cc-status owns the file and publishes the
// merged settings as shared "cc.settings"; the dialog and other mods change it with shared "cc.settings.update".
// Paid features (Slack sweep, standup) start off. install.mjs imports DEFAULTS to write a new file.

import * as fs from "fs/promises";

export const DEFAULTS = {
  repoRoots: null, // null: the parent folders of the repos open in Herdr
  github: { enabled: true, everyMin: 3, reviews: "direct" },
  // Repos on bitbucket.org, through Bitbucket's API, checked with GitHub's interval. keychain: the Keychain item
  // (service name) holding a Bitbucket-scoped Atlassian API token, with your Atlassian email as its account.
  bitbucket: { enabled: true, keychain: "herdr-bitbucket" },
  // The PRs panel: open and draft PRs you wrote, review or follow, on GitHub and Bitbucket (whichever is on).
  prs: { enabled: true, everyMin: 10 },
  // site: the Jira host (you.atlassian.net); empty, the first fetch finds it and saves it. jql: empty for the default,
  // your unresolved issues (DEFAULT_JQL in cc-status/jira.js). branchPattern: Start's new branch name, with {key}
  // (eng-412), {KEY} (ENG-412) and {slug} (the title), e.g. "feature/jd/{key}-{slug}".
  // keychain: the Keychain item with a Jira-scoped Atlassian API token (read:jira-work, write:jira-work,
  // read:jira-user; your Atlassian email as the account). With one, Jira is read through its REST API, free;
  // without, through Claude's Atlassian connector (model is that run's).
  jira: { enabled: true, everyMin: 15, hours: [7, 22], model: "haiku", site: "", jql: "", branchPattern: "{key}-{slug}", keychain: "herdr-jira" },
  slack: { enabled: false, everyMin: 60, hours: [9, 19], model: "sonnet" },
  standup: { enabled: false, times: [23], weekdaysOnly: true, cutover: 18, model: "sonnet" },
  // extra: Claude's extra-usage credits as a bar too, shown only when the plan has them on.
  usage: { claude: true, codex: true, extra: true },
  // The status bar's System pill (CPU, memory, disk, network), read every everySec seconds while it's on.
  system: { enabled: true, everySec: 5 },
  demo: false, // sample data and no fetching, for scripts/preview.mjs
};

const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);

// Defaults under whatever the file sets, one level deep, so a new setting appears without editing the file.
export function withDefaults(s) {
  const out = {};
  for (const [k, v] of Object.entries(DEFAULTS)) out[k] = isObject(v) ? { ...v, ...(isObject(s?.[k]) ? s[k] : {}) } : s?.[k] !== undefined ? s[k] : v;
  return out;
}

export function patch(s, p) {
  const out = { ...s };
  for (const [k, v] of Object.entries(p ?? {})) out[k] = isObject(v) && isObject(s[k]) ? { ...s[k], ...v } : v;
  return out;
}

export async function loadSettings(path) {
  try { return { settings: withDefaults(JSON.parse(await fs.readFile(path, "utf8"))), error: null, missing: false }; }
  catch (e) { return { settings: withDefaults({}), error: String(e?.message ?? e).includes("No such") || String(e).includes("ENOENT") ? null : String(e?.message ?? e), missing: true }; }
}

export async function saveSettings(path, s) {
  await fs.writeFile(path, JSON.stringify(s, null, 2) + "\n");
}

// [from, to) in local hours; [0, 24] is all day, and a range can wrap past midnight.
export const inHours = (h, [from, to]) => (from <= to ? h >= from && h < to : h >= from || h < to);
