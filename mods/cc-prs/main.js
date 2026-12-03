// Open and draft pull requests you're on: yours, those you review, and those you follow (Bitbucket: you've commented
// on or approved it; GitHub: you've commented, or are mentioned or assigned). The list comes from cc-status (shared
// "cc.prs", see cc-status/prs.js); this panel only asks for a refresh.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, panes, shared, setShared, theme, run, exec, openOverlay } from "herdr";

const SECTIONS = [
  { role: "author", label: "Mine" },
  { role: "reviewer", label: "Reviewing" },
  { role: "watching", label: "Watching" },
];

function ago(ms) {
  const m = Math.floor((Date.now() - ms) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

// Keep in step with cc-status/prs.js.
const needsYou = (i) => i.role === "reviewer" && !i.yours && !i.draft;

// The space and tab with the PR's branch checked out, if any.
function linkOf(pr, allPanes, allSpaces) {
  const pane = pr.branch && allPanes.find((p) => p.branch === pr.branch);
  if (!pane) return null;
  const space = allSpaces.find((s) => s.tabs.some((t) => t.id === pane.tab));
  const tab = space?.tabs.find((t) => t.id === pane.tab);
  return space && tab ? { space, tab } : null;
}

export default class Prs extends View {
  init(_props, cx) {
    try { this.folded = JSON.parse(localStorage.getItem("folded") ?? "{}") ?? {}; } catch { this.folded = {}; }
    cx.timer.every(60_000, (cx) => cx.notify());
    const p = shared("cc.prs") ?? {};
    if (!p.at && !p.running) setShared("cc.prs.request", Date.now());
  }

  fold(role, cx) {
    this.folded = { ...this.folded, [role]: !this.folded[role] };
    try { localStorage.setItem("folded", JSON.stringify(this.folded)); } catch {}
    cx.notify();
  }

  // Off, no source on, or no Bitbucket token: what to do, instead of an empty list.
  notice(t, data) {
    const st = shared("cc.settings") ?? {};
    const settings = (p) => setShared("cc.settings.update", { patch: p, at: Date.now() });
    const openSettings = () => openOverlay({ mod: "cc-settings", kind: "dialog", width: 640, height: 0.85 });
    const button = (id, label, primary, action) => div().id(id).px(12).py(5).rounded(6).text_size(12).font_medium().border_1()
      .border_color(primary ? t.solid : t.border).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .hover((s) => s.opacity(0.85)).on_click(() => action()).child(label);
    const box = (title, body, ...buttons) => v_flex().p(20).gap(10)
      .child(div().font_semibold().child(title))
      .child(div().text_size(12.5).text_color(t.muted).line_height(1.5).child(body))
      .child(h_flex().gap(8).pt(4).children(buttons));
    if (st.prs?.enabled === false) return box("The PRs tab is off", "It lists the open and draft pull requests you wrote, review or follow.",
      button("prs-on", "Turn it on", true, () => settings({ prs: { enabled: true } })));
    if (st.github?.enabled === false && st.bitbucket?.enabled === false) return box("GitHub and Bitbucket are both off",
      "Turn one on in Settings to list your pull requests.", button("prs-settings", "Settings", true, openSettings));
    if (st.github?.enabled === false && shared("cc.bitbucket")?.missing && !data.items?.length) return box("No Bitbucket token yet",
      "Pull requests on bitbucket.org are read with an Atlassian API token kept in the Keychain. Settings → Bitbucket says how to add one.",
      button("prs-settings", "Settings", true, openSettings));
    return null;
  }

  render() {
    const t = theme();
    const data = shared("cc.prs") ?? {};
    const items = data.items ?? [];
    const allPanes = panes(), allSpaces = spaces();
    const stop = (_e, cx) => cx.stop_propagation();
    const open = (url) => url && exec("open", [url]);

    const dot = (status) => status === "working"
      ? div().size(9).rounded(5).border_2().border_color(t.working)
      : div().size(8).rounded(4).bg(status ? t[status] : t.dim);

    // Where the PR stands, from your side: your review for one you review, the reviewers' for yours.
    const standing = (i) => {
      if (needsYou(i)) return ["Review", t.accent, true];
      if (i.role === "reviewer") return i.yours === "approved" ? ["Approved", t.done] : i.yours === "changes" ? ["Changes requested", t.working] : i.yours ? ["Reviewed", t.dim] : null;
      return i.review === "APPROVED" ? ["Approved", t.done] : i.review === "CHANGES_REQUESTED" ? ["Changes requested", t.working] : null;
    };
    const ci = (i) => i.ci === "fail" ? ["✕ checks", t.blocked] : i.ci === "pending" ? ["◌ checks", t.working] : i.ci === "pass" ? ["✓ checks", t.done] : null;

    const row = (i) => {
      const link = linkOf(i, allPanes, allSpaces);
      const st = standing(i), c = ci(i);
      const meta = [`${i.repo.split("/").pop()} #${i.number}${i.target ? ` → ${i.target}` : ""}`, i.role !== "author" && i.author, ago(i.updated)].filter(Boolean).join(" · ");
      return v_flex().id(`pr-${i.key}`).w_full().px(14).py(8).gap(4).hover((s) => s.bg(t.hover)).on_click(() => open(i.url))
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().font_medium().text_color(i.draft ? t.muted : t.foreground).child(i.title))
          .when(Boolean(st), (el) => el.child(div().flex_none().text_size(11).when(Boolean(st?.[2]), (d) => d.font_semibold()).text_color(st[1]).child(st[0]))))
        .child(h_flex().gap(8).items_center().text_size(11.5).text_color(t.muted)
          .child(div().flex_1().min_w(0).truncate().child(meta))
          .when(i.draft, (el) => el.child(div().flex_none().px(5).rounded(4).border_1().border_color(t.border).text_size(10.5).text_color(t.dim).child("Draft")))
          .when(Boolean(c), (el) => el.child(div().flex_none().text_color(c[1]).child(c[0]))))
        .when(Boolean(link), (el) => el.child(h_flex().id(`go-${i.key}`).gap(8).items_center().text_size(11.5).text_color(t.muted)
          .hover((s) => s.text_color(t.foreground)).on_mouse_down("left", stop)
          .on_click((_e, cx) => { cx.stop_propagation(); run("space.select", { id: link.space.id }); run("tab.select", { id: link.tab.id }); })
          .child(dot(link.tab.status))
          .child(div().flex_1().min_w(0).truncate().child(`${link.space.name} › ${link.tab.name}${link.tab.status === "blocked" ? " · needs you" : link.tab.status ? ` · ${link.tab.status}` : ""}`))));
    };

    const section = ({ role, label }) => {
      const list = items.filter((i) => i.role === role);
      if (!list.length) return [];
      const folded = Boolean(this.folded[role]), waiting = list.filter(needsYou).length;
      return [
        h_flex().id(`ps-${role}`).px(14).pt(10).pb(4).gap(8).items_center().text_size(11.5)
          .on_click((_e, cx) => this.fold(role, cx))
          .child(div().font_semibold().text_color(t.foreground).child(label))
          .child(div().text_color(t.dim).child(String(list.length)))
          .when(waiting > 0, (el) => el.child(div().text_color(t.accent).child(`${waiting} waiting on you`)))
          .child(div().flex_1())
          .child(div().text_color(t.dim).child(folded ? "show" : "hide")),
        ...(folded ? [] : list.map(row)),
      ];
    };

    const sync = data.running ? "checking…" : data.at ? ago(data.at) : "";
    const notice = this.notice(t, data);
    const refresh = () => setShared("cc.prs.request", Date.now());

    return v_flex().id("cc-prs").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Pull requests"))
        .child(div().text_size(11).text_color(t.dim).child(items.length ? String(items.length) : ""))
        .child(div().flex_1())
        .child(div().id("cc-prs-refresh").text_size(11).text_color(t.dim).hover((s) => s.text_color(t.foreground))
          .on_click(() => refresh()).child(sync ? `${sync} · refresh` : "refresh")))
      .when(Boolean(notice), (el) => el.child(notice))
      .when(!notice && Boolean(data.error), (el) => el.child(v_flex().flex_none().px(14).py(8).gap(2).bg(t.raised).border_b(1).border_color(t.border)
        .child(div().text_size(12).text_color(t.blocked).child(`Couldn't read everything: ${data.error}`))
        .child(div().text_size(11.5).text_color(t.dim).child("What the last check found is kept. Click refresh to try again."))))
      .when(!notice, (el) => el.child(v_flex().id("cc-prs-list").flex_1().min_h(0).overflow_y_scrollbar()
        .children(SECTIONS.flatMap(section))
        .when(items.length === 0, (el) => el.child(div().p(24).text_center().text_color(t.dim)
          .child(data.running ? "Looking for your pull requests…" : data.at ? "No open pull requests you're on" : "Not loaded yet")))));
  }
}
