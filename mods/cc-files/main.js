// A lazy file browser for the focused pane's folder, with bounded previews that can be edited and saved.
// Herdr's shipped `files` mod (herdr-app 0.1.21) plus each file's modification date (see modified() and when())
// and editing (edit.js has the rules; see save(), go() and the bars in render()), and a right-click menu: menu().
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, writeTextFile, watchFolder, openOverlay, theme, settings, window, props } from "herdr";
import { describeText, indentOf, save as saveText } from "./edit.js";

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
const key = () => JSON.stringify(location());
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const PER_FOLDER = 500, TOTAL = 5000;
const under = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;

async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // Links keep directory attributes even when dangling; check their target.
    // Other reparse points (OneDrive's folders) have no LinkType and are folders.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  await modified(path, out.filter(e => !e.dir), on);
  return out;
}

// Sets `mtime` (ms) on the entries, with one stat call for the folder: GNU stat, else BSD (macOS).
// A file that vanished between the listing and the stat leaves the line count off, and then no
// entry gets a date rather than a wrong one.
const statFlavor = new Map(); // machine (null: this one) -> "gnu" | "bsd"
async function modified(folder, entries, on) {
  if (!entries.length) return;
  const paths = entries.map(e => `${folder}/${e.name}`);
  const run = flavor => exec("stat", [...(flavor === "gnu" ? ["-c", "%Y"] : ["-f", "%m"]), "--", ...paths], { on }).catch(() => null);
  const known = statFlavor.get(on);
  let r = await run(known ?? "gnu");
  if (!known) {
    if (r?.stdout) statFlavor.set(on, "gnu");
    else { r = await run("bsd"); if (r?.stdout) statFlavor.set(on, "bsd"); }
  }
  const lines = r?.stdout?.split("\n").filter(Boolean) ?? [];
  if (lines.length !== entries.length) return;
  lines.forEach((s, i) => { const n = Number(s); if (Number.isFinite(n)) entries[i].mtime = n * 1000; });
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = n => String(n).padStart(2, "0");
// Today: 14:05. This year: Nov 25. Older: Nov 2024.
function when(ms) {
  const d = new Date(ms), now = new Date();
  if (d.toDateString() === now.toDateString()) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.getFullYear() === now.getFullYear() ? `${MONTHS[d.getMonth()]} ${d.getDate()}` : `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
const fullDate = ms => { const d = new Date(ms); return `Modified ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

const SAVE_ACTION = "cc-files-save";
const mac = () => window()?.platform === "macos";
// Herdr spells the platform key `cmd` everywhere, which on Windows and Linux is the Windows key: use Ctrl there.
const SAVE_KEY = () => mac() ? "cmd-s" : "ctrl-s";

export default class Files extends View {
  init(_props, cx) {
    this.saved = new Map();
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    // The open file's editing state: disk (its text as read), editable, note (why not), dirty, conflict ({ now }: the
    // file changed under us), leaving ({ path }: where an unsaved file was asked to go), saving, failed.
    this.edit = {};
    // The keymap is the app's, not this view's: bind once however many copies of the panel exist.
    const bound = globalThis[Symbol.for("cc-files.save-key")] ??= new Set();
    if (!bound.has(SAVE_KEY())) { bound.add(SAVE_KEY()); cx.bind_keys([{ keystroke: SAVE_KEY(), action: SAVE_ACTION, context: "CcFiles" }]); }
    this.refresh(cx);
    cx.timer.every(500, cx => { this.syncDirty(cx); this.refreshIfDue(cx); });
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? under(root, path) : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        // Unsaved edits stay with their space: the editor isn't released, and comes back as it was.
        const keep = this.edit.dirty ? { code: this.code, edit: this.edit } : null;
        if (keep) this.code = null;
        this.saved.set(this.context.key, { folders: this.folders, file: this.file, keep });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.show(null); this.error = null; this.limited = false;
      this.loading = false;
      if (saved?.keep) { this.file = saved.file; this.code = saved.keep.code; this.edit = saved.keep.edit; saved.keep = null; }
      else if (saved?.file) this.show(saved.file, cx);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const marks = {};
        let covered = dirtyAtListing;
        if (top?.code === 0) {
          const root = top.stdout.trim();
          const scan = await repoStatus(root, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[under(root, entry.slice(3))] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        } else {
          context.watchAt = Date.now();
        }
        if (!this.current(context)) return;
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        this.marks = marks; this.error = null;
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  show(path, cx) {
    this.code?.release(); this.code = null; this.file = path; this.fileError = null; this.edit = {};
    if (!path || !cx) return;
    const context = this.context, root = this.root, on = this.on;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(under(root, path), { on });
        if (this.file !== path || !this.current(context)) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        const shown = describeText(text, { remote: Boolean(on) });
        if (shown.error) { this.fileError = shown.error; return; }
        const t = theme(), ext = path.includes(".") ? path.split(".").pop() : "txt";
        const state = EditorState.new({ language: LANG[ext] ?? ext, readonly: !shown.editable, value: shown.value,
          // The panel is narrow: wrap what you edit. Tab follows the file's own indent.
          ...(shown.editable ? { soft_wrap: true, ...indentOf(text) } : {}),
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
        this.code = state;
        this.edit = { editable: shown.editable, note: shown.note, disk: text };
        if (shown.editable) state.on("change", (_e, cx) => { if (this.code === state) this.syncDirty(cx); });
      } catch { if (this.file === path && this.current(context)) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { cx.notify(); }
    });
  }

  // Whether the editor holds what's on disk. "change" says so as you type; the timer checks too, because a change
  // made some other way (undo, paste) isn't known to report.
  syncDirty(cx) {
    const e = this.edit;
    if (!this.code || !e.editable) return;
    const dirty = this.code.value() !== e.disk;
    if (dirty !== Boolean(e.dirty)) { e.dirty = dirty; cx.notify(); }
  }

  // Opens a file, or the tree (null), unless the open one has unsaved edits: then it asks first (see the bar).
  go(path, cx) {
    if (this.edit.dirty) this.edit.leaving = { path };
    else this.show(path, cx);
    cx.notify();
  }

  // Writes the editor's text over the file. `overwrite` is for a file that changed meanwhile: it replaces the
  // text just seen instead of the text first read.
  save(cx, { overwrite = false } = {}) {
    const e = this.edit, state = this.code;
    if (!state || !e.editable || e.saving || (e.conflict && !overwrite) || (!e.dirty && !overwrite)) return;
    const abs = under(this.root, this.file), text = state.value(), expected = overwrite ? e.conflict.now : e.disk;
    e.saving = true; e.failed = null;
    cx.notify();
    cx.spawn(async cx => {
      let r;
      try { r = await saveText({ write: writeTextFile, read: p => readTextFile(p) }, abs, text, expected); }
      catch (error) { r = { failed: String(error?.message ?? error) }; }
      e.saving = false;
      if (r.saved) {
        e.disk = text; e.conflict = null;
        // Typed since the save began? The editor is gone if the file was closed meanwhile.
        try { e.dirty = state.value() !== text; } catch { e.dirty = false; }
        if (e.leaving && !e.dirty && this.edit === e) this.show(e.leaving.path, cx);
      } else if (r.conflict !== undefined) e.conflict = { now: r.conflict };
      else e.failed = r.failed;
      cx.notify();
    });
  }

  // Right-click: the file menu (cc-file-menu) for a path under the shown folder; null is the folder itself.
  menu(path, dir) {
    // Only this machine's files can be shown (another machine's have no window here), and under WSL a space's
    // paths are the Linux guest's, which Explorer can't open.
    if (!this.root || this.on || (window()?.platform === "windows" && settings()?.wsl)) return;
    // 44 px: one 31 px row, the menu's 5 px padding and its border.
    openOverlay({ mod: "cc-file-menu", kind: "popup", width: 220, height: 44, props: { path: path ? under(this.root, path) : this.root, dir } });
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[under(this.root, path)];
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.show(path, cx))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.menu(path, entry.dir); })
        .child(entry.dir ? svg(`mods/cc-files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/cc-files/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(entry.mtime !== undefined, el => el.child(div().id(`file-mtime-${path}`).flex_none().text_size(11).text_color(t.dim).tooltip(fullDate(entry.mtime)).child(when(entry.mtime))))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme();
    const font = this.code ? settings() : null;
    const bare = props()?.bare === true;
    const e = this.edit;
    const button = (id, label, primary, action, tip) => div().id(id).flex_none().px(8).py(2).rounded(5).text_size(11).font_medium().border_1()
      .border_color(primary ? t.solid : t.border).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .hover(s => s.opacity(0.85)).when(Boolean(tip), el => el.tooltip(tip)).on_click((_e, cx) => action(cx)).child(label);
    // One notice under the header, most pressing first: the file changed under us, a save failed, we're asked to
    // leave unsaved edits, or it's read-only.
    const notice = (text, ...buttons) => v_flex().flex_none().px(14).py(8).gap(6).border_b(1).border_color(t.border).bg(t.raised)
      .child(div().text_size(12).text_color(t.foreground).child(text))
      .child(h_flex().gap(6).children(buttons));
    const gone = e.conflict && e.conflict.now === null;
    const bar = e.conflict
      ? notice(gone ? "This file was deleted since you opened it." : "This file changed on disk since you opened it.",
        button("files-overwrite", gone ? "Recreate" : "Overwrite", true, cx => this.save(cx, { overwrite: true })),
        ...(gone ? [] : [button("files-reload", "Reload", false, cx => { this.show(this.file, cx); cx.notify(); }, "Drop my edits and read the file again")]),
        button("files-keep", "Keep editing", false, cx => { e.conflict = null; e.leaving = null; cx.notify(); }))
      : e.failed
        ? notice(`Could not save: ${e.failed}`, button("files-dismiss", "Dismiss", false, cx => { e.failed = null; cx.notify(); }))
        : e.leaving
          ? notice("This file has unsaved changes.",
            button("files-leave-save", e.saving ? "Saving…" : "Save", true, cx => this.save(cx)),
            button("files-leave-discard", "Discard", false, cx => { this.show(e.leaving.path, cx); cx.notify(); }),
            button("files-leave-cancel", "Cancel", false, cx => { e.leaving = null; cx.notify(); }))
          : e.note
            ? div().flex_none().px(14).py(5).text_size(11).text_color(t.dim).border_b(1).border_color(t.border).child(e.note)
            : null;
    return v_flex().id("files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      // ⌘S (Ctrl+S) while the keyboard is in the editor: the binding made in init dispatches the action handled
      // here. The key handler is a fallback in case the key reaches this view as a plain key press instead;
      // if both ran, the second save would find one already running and do nothing.
      .key_context("CcFiles").on_action(SAVE_ACTION, (_ev, cx) => this.save(cx))
      .on_key_down((ev, cx) => { if (ev.keystroke === SAVE_KEY() && !ev.is_held && this.code) { cx.stop_propagation(); this.save(cx); } })
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().id("files-header").h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.menu(this.file, !this.file); })
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => this.go(null, cx)).child("←")))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Files"))
        .child(h_flex().flex_1().min_w(0).gap(6).items_center().justify_end()
          .when(Boolean(e.dirty), el => el.child(div().id("files-dirty").flex_none().text_color(t.blocked).tooltip("Unsaved changes").child("●")))
          .child(div().min_w(0).truncate().text_right().text_size(bare ? 12.5 : 12).text_color(t.dim).child(this.file ?? this.root?.split(/[\\/]/).pop() ?? "")))
        .when(Boolean(e.dirty), el => el
          .child(button("files-revert", "Revert", false, cx => { this.show(this.file, cx); cx.notify(); }, "Drop my edits and read the file again"))
          .child(button("files-save", e.saving ? "Saving…" : "Save", true, cx => this.save(cx), mac() ? "Save (⌘S)" : "Save (Ctrl+S)"))))
      .when(!this.file, el => el.child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6).on_mouse_down("right", (_e, cx) => this.menu(null, true)).children(this.rows("", 0, [], t))
        .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))))
      .when(Boolean(this.file) && Boolean(bar), el => el.child(bar))
      .when(Boolean(this.file), el => el.child(this.code
        ? Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0)
        : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…")));
  }
}
