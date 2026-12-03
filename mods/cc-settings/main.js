// Command Center settings: what runs, how often, with which model, and roughly what it costs a day.
// Reads shared "cc.settings" and saves through cc-status (shared "cc.settings.update"), which writes
// ~/.config/herdr-app/command-center.json.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { shared, setShared, theme, props, closeOverlay, home } from "herdr";

const HOURS = [{ id: "9-19", label: "09–19", v: [9, 19] }, { id: "7-22", label: "07–22", v: [7, 22] }, { id: "0-24", label: "All day", v: [0, 24] }];
const MODELS = [{ id: "haiku", label: "Haiku" }, { id: "sonnet", label: "Sonnet" }];
const STANDUP_TIMES = [9, 10, 11, 12, 17, 18, 19, 21, 23];
// Rough cost of one run, in dollars, from runs measured while building this; a guide, not a bill.
const RUN = { jira: { haiku: 0.008, sonnet: 0.05 }, slack: { haiku: 0.06, sonnet: 0.35 }, standup: { haiku: 0.05, sonnet: 0.25 } };

const span = ([from, to]) => (from <= to ? to - from : 24 - from + to);
const tilde = (p) => p.replace(home(), "~");
const untilde = (p) => p.trim().replace(/^~(?=\/|$)/, home());
const clone = (v) => JSON.parse(JSON.stringify(v));

export function dailyCost(s) {
  const runs = (x) => (x.enabled ? (span(x.hours) * 60) / x.everyMin : 0);
  // Read with an API token (shared cc.jira via "api"), Jira costs nothing.
  const jira = shared("cc.jira")?.via === "api" ? 0 : runs(s.jira) * RUN.jira[s.jira.model];
  const slack = runs(s.slack) * RUN.slack[s.slack.model];
  const standup = s.standup.enabled ? s.standup.times.length * RUN.standup[s.standup.model] : 0;
  return { jira, slack, standup, total: jira + slack + standup };
}

export default class Settings extends View {
  init(_props, cx) {
    const s = shared("cc.settings");
    this.draft = s ? clone({ repoRoots: s.repoRoots, github: s.github, bitbucket: s.bitbucket, jira: s.jira, slack: s.slack, standup: s.standup, usage: s.usage, system: s.system ?? { enabled: true, everySec: 5 }, prs: s.prs ?? { enabled: true, everyMin: 10 } }) : null;
    this.roots = InputState.new({ value: (s?.repoRoots ?? []).map(tilde).join(", "), placeholder: "Leave empty: the folders of the repos open in Herdr" });
    this.site = InputState.new({ value: s?.jira?.site ?? "", placeholder: "Leave empty: found on the first check (you.atlassian.net)" });
    this.jql = InputState.new({ value: s?.jira?.jql ?? "", placeholder: "Leave empty: issues assigned to you that aren't done" });
    this.branch = InputState.new({ value: s?.jira?.branchPattern ?? "", placeholder: "{key}-{slug}" });
    this.handle = cx.focus_handle();
  }

  save() {
    const roots = this.roots.value().split(",").map(untilde).filter(Boolean);
    // A pasted URL is fine: only its host is kept.
    const site = this.site.value().trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    const jira = { ...this.draft.jira, site, jql: this.jql.value().trim(), branchPattern: this.branch.value().trim() || "{key}-{slug}" };
    setShared("cc.settings.update", { patch: { ...this.draft, jira, repoRoots: roots.length ? roots : null }, at: Date.now() });
    closeOverlay(props()?.overlay);
  }

  // How Jira is read: the API token (free), or the connector with how to add a token; from cc-status's last fetch.
  jiraStatus(t, keychain) {
    const j = shared("cc.jira") ?? {};
    const line = (text, color) => div().pb(4).text_size(12).text_color(color).line_height(1.5).child(text);
    if (j.via === "api" && !j.error) return line(`Read with your API token${j.user ? ` as ${j.user}` : ""}: free. Token: Keychain item "${keychain}".`, t.muted);
    if (j.via === "api") return line(`${j.error}. The token is the Keychain item "${keychain}".`, t.blocked);
    return v_flex().pb(4).gap(4)
      .child(line(j.via === "connector" ? "Read through Claude's Atlassian connector: about 1¢ a run." : "Not read yet.", t.muted))
      .child(line(`For free reads: an Atlassian API token with scopes, app Jira (read:jira-work, write:jira-work, read:jira-user), copied, then in Terminal:`, t.dim))
      .child(div().text_size(11.5).font_family("monospace").text_color(t.foreground)
        .child(`printf 'add-generic-password -U -s ${keychain} -a YOUR_ATLASSIAN_EMAIL -w %s\\n' "$(pbpaste)" | security -i; pbcopy < /dev/null`));
  }

  // Signed in, no token yet (with how to add one), or what went wrong: from cc-status's last PR check.
  bitbucketStatus(t, keychain) {
    const b = shared("cc.bitbucket") ?? {};
    const line = (text, color) => div().text_size(12).text_color(color).line_height(1.5).child(text);
    if (b.user) return line(`Signed in as ${b.user}. Token: Keychain item "${keychain}".`, t.muted);
    if (b.error) return line(`${b.error}. The token is the Keychain item "${keychain}".`, t.blocked);
    return v_flex().gap(4)
      .child(line(b.missing ? `No token yet: nothing is checked until there is one.` : "Not checked yet: it's read at the next PR check.", t.muted))
      .child(line(`Make an Atlassian API token with scopes, app Bitbucket (read:user, read:repository, read:pullrequest, read:pipeline), copy it, then run in Terminal:`, t.dim))
      .child(div().text_size(11.5).font_family("monospace").text_color(t.foreground)
        .child(`printf 'add-generic-password -U -s ${keychain} -a YOUR_ATLASSIAN_EMAIL -w %s\\n' "$(pbpaste)" | security -i; pbcopy < /dev/null`));
  }

  render() {
    const t = theme();
    const d = this.draft;
    const close = () => closeOverlay(props()?.overlay);
    if (!d) return v_flex().p(24).bg(t.popover).text_color(t.dim).child("Settings aren't loaded yet. The status bar loads them; try again in a moment.");

    const seg = (id, options, value, pick) => h_flex().p(2).gap(2).rounded(7).bg(t.background).border_1().border_color(t.border).children(options.map((o) =>
      div().id(`${id}-${o.id}`).px(10).py(4).rounded(5).text_size(12).cursor_pointer()
        .bg(value === o.id ? t.selected : t.background).text_color(value === o.id ? t.foreground : t.muted)
        .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { pick(o.id); cx.notify(); }).child(o.label)));
    const toggle = (id, on, flip) => h_flex().id(id).w(34).h(20).p(2).rounded(10).cursor_pointer().bg(on ? t.accent : t.raised)
      .border_1().border_color(on ? t.accent : t.input).justify_start().when(on, (el) => el.justify_end())
      .on_click((_e, cx) => { flip(); cx.notify(); })
      .child(div().size(14).rounded(7).bg(on ? t.accent_foreground : t.muted));
    const row = (label, control, note) => h_flex().gap(12).items_center().py(5)
      .child(v_flex().w(150).flex_none().gap(1).child(div().text_size(12.5).child(label)).when(Boolean(note), (el) => el.child(div().text_size(11).text_color(t.dim).child(note))))
      .child(div().flex_1().min_w(0).child(control));
    const card = (id, title, sub, enabled, flip, body) => v_flex().id(id).p(14).gap(4).rounded(10).bg(t.background).border_1().border_color(t.border)
      .child(h_flex().gap(10).items_center()
        .child(v_flex().flex_1().min_w(0).gap(1).child(div().font_semibold().child(title)).child(div().text_size(11.5).text_color(t.dim).child(sub)))
        .when(Boolean(flip), (el) => el.child(toggle(`${id}-on`, enabled, flip))))
      .when(enabled !== false, (el) => el.child(v_flex().pt(6).children(body)));
    const hours = (x) => seg(`${x}-hours`, HOURS, HOURS.find((h) => h.v.join() === d[x].hours.join())?.id ?? "", (id) => { d[x].hours = HOURS.find((h) => h.id === id).v; });
    const every = (x, options) => seg(`${x}-every`, options.map((m) => ({ id: m, label: m < 60 ? `${m} min` : `${m / 60} h` })), d[x].everyMin, (v) => { d[x].everyMin = v; });

    const cost = dailyCost(d);
    const money = (v) => (v < 0.01 ? "<1¢" : `$${v.toFixed(2)}`);

    return v_flex().id("cc-settings").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { close(); cx.stop_propagation(); } })
      .size_full().bg(t.popover).text_color(t.foreground).text_size(13)
      .child(v_flex().flex_none().px(20).pt(18).pb(12).gap(4).border_b(1).border_color(t.border)
        .child(h_flex().items_center().child(div().flex_1().text_size(16).font_semibold().child("Command Center settings")).child(div().text_size(11).text_color(t.dim).child("Esc")))
        .child(div().text_size(12).text_color(cost.total > 5 ? t.working : t.muted).child(
          `About ${money(cost.total)} a day in Claude runs at these settings` +
          ` (Slack ${money(cost.slack)}, Jira ${money(cost.jira)}, standup ${money(cost.standup)}). Task summaries add 1–2¢ per agent turn that changes code.`)))
      .child(v_flex().id("cc-settings-body").flex_1().min_h(0).overflow_y_scrollbar().px(20).py(14).gap(12)
        .child(card("gh", "GitHub", "PR checks for your spaces' branches and review requests, through gh. Free.", d.github.enabled, () => { d.github.enabled = !d.github.enabled; }, [
          row("Check every", seg("gh-every", [3, 5, 10].map((m) => ({ id: m, label: `${m} min` })), d.github.everyMin, (v) => { d.github.everyMin = v; })),
          row("Review requests", seg("gh-rev", [{ id: "direct", label: "Asked of me" }, { id: "all", label: "Including my teams" }], d.github.reviews, (v) => { d.github.reviews = v; })),
        ]))
        .child(card("bb", "Bitbucket", "PR checks for repos on bitbucket.org and review requests in your repo folders, through Bitbucket's API. Free; checked as often as GitHub.",
          d.bitbucket.enabled, () => { d.bitbucket.enabled = !d.bitbucket.enabled; }, [this.bitbucketStatus(t, d.bitbucket.keychain)]))
        .child(card("prs", "PRs tab", "Open and draft pull requests you wrote, review or follow, through GitHub and Bitbucket above. On Bitbucket, one call per repo changed in the last 60 days, each check.",
          d.prs.enabled, () => { d.prs.enabled = !d.prs.enabled; }, [
            row("Check every", seg("prs-every", [5, 10, 30].map((m) => ({ id: m, label: `${m} min` })), d.prs.everyMin, (v) => { d.prs.everyMin = v; })),
          ]))
        .child(card("jira", "Jira", "Your open issues, through Jira's API with a token (free), else Claude's Atlassian connector.", d.jira.enabled, () => { d.jira.enabled = !d.jira.enabled; }, [
          this.jiraStatus(t, d.jira.keychain ?? "herdr-jira"),
          row("Check every", every("jira", [5, 15, 30, 60])),
          row("Between", hours("jira")),
          row("Model", seg("jira-model", MODELS, d.jira.model, (v) => { d.jira.model = v; }), "Haiku is enough: it only runs the search"),
          row("Site", Input.new(this.site).h(30).px(10).rounded(7).border_1().border_color(t.input).bg(t.popover).text_size(12.5)),
          row("JQL", Input.new(this.jql).h(30).px(10).rounded(7).border_1().border_color(t.input).bg(t.popover).text_size(12.5), "Which issues to list"),
          row("Branch name", Input.new(this.branch).h(30).px(10).rounded(7).border_1().border_color(t.input).bg(t.popover).text_size(12.5),
            "For Start: {key} eng-412, {KEY} ENG-412, {slug} the title"),
        ]))
        .child(card("sl", "Slack sweep", "Asks in your DMs and @-mentions, through Claude's Slack connector. Read only.", d.slack.enabled, () => { d.slack.enabled = !d.slack.enabled; }, [
          row("Sweep every", every("slack", [30, 60, 120])),
          row("Between", hours("slack")),
          row("Model", seg("sl-model", MODELS, d.slack.model, (v) => { d.slack.model = v; }), "Sonnet judges asks better"),
        ]))
        .child(card("su", "Standup draft", "\"What did you accomplish?\" from commits, PRs, task notes, Jira and Slack.", d.standup.enabled, () => { d.standup.enabled = !d.standup.enabled; }, [
          row("Write at", h_flex().gap(4).flex_wrap().children(STANDUP_TIMES.map((h) => {
            const on = d.standup.times.includes(h);
            return div().id(`su-t-${h}`).px(8).py(3).rounded(5).text_size(12).cursor_pointer().border_1()
              .border_color(on ? t.accent : t.border).bg(on ? t.selected : t.background).text_color(on ? t.foreground : t.muted)
              .on_click((_e, cx) => { d.standup.times = on ? d.standup.times.filter((x) => x !== h) : [...d.standup.times, h].sort((a, b) => a - b); if (!d.standup.times.length) d.standup.times = [h]; cx.notify(); })
              .child(`${String(h).padStart(2, "0")}:00`);
          })), "Before the switch hour it writes the previous working day"),
          row("New day from", seg("su-cut", [17, 18, 19, 20].map((h) => ({ id: h, label: `${h}:00` })), d.standup.cutover, (v) => { d.standup.cutover = v; })),
          row("Weekends", seg("su-wk", [{ id: true, label: "Skip" }, { id: false, label: "Include" }], d.standup.weekdaysOnly, (v) => { d.standup.weekdaysOnly = v; })),
          row("Model", seg("su-model", MODELS, d.standup.model, (v) => { d.standup.model = v; })),
        ]))
        .child(card("repos", "Repo folders", "Where Start from issue, the standup and the Board look for repos (three levels deep).", undefined, null, [
          Input.new(this.roots).h(32).px(10).rounded(7).border_1().border_color(t.input).bg(t.popover).text_size(12.5),
          div().pt(4).text_size(11).text_color(t.dim).child("Comma separated. Empty: the folders of the repos open in Herdr."),
        ]))
        .child(card("use", "Usage bars", "Plan limits at the foot of the sidebar. Claude's come from your Claude Code login in the Keychain.", undefined, null, [
          row("Claude Code", toggle("use-claude", d.usage.claude, () => { d.usage.claude = !d.usage.claude; })),
          row("Extra usage", toggle("use-extra", d.usage.extra !== false, () => { d.usage.extra = d.usage.extra === false; }),
            "Claude's pay-as-you-go credits, when your plan has them on"),
          row("Codex", toggle("use-codex", d.usage.codex, () => { d.usage.codex = !d.usage.codex; })),
        ]))
        .child(card("sys", "System in the status bar", "CPU, memory, disk and network; click it for history and the busiest processes.",
          d.system.enabled, () => { d.system.enabled = !d.system.enabled; }, [
            row("Every", seg("sys-every", [2, 5, 10, 30].map((n) => ({ id: n, label: `${n} s` })), d.system.everySec, (v) => { d.system.everySec = v; }),
              "Each reading runs top, vm_stat, df and netstat"),
          ])))
      .child(h_flex().flex_none().px(20).py(12).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(tilde(shared("cc.settings")?.file ?? "")))
        .child(h_flex().id("set-cancel").h(32).px(14).items_center().rounded(8).border_1().border_color(t.input).bg(t.raised).text_size(12.5).cursor_pointer()
          .on_click(() => close()).child("Cancel"))
        .child(h_flex().id("set-save").h(32).px(14).items_center().rounded(8).border_1().border_color(t.solid).bg(t.solid).text_color(t.solid_foreground)
          .text_size(12.5).font_medium().cursor_pointer().on_click(() => this.save()).child("Save")));
  }
}
