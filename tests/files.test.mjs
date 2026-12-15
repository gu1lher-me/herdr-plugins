// node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { PREVIEW_LIMIT, describeText, indentOf, save } from "../mods/cc-files/edit.js";
import { revealCommand, revealLabel } from "../mods/cc-file-menu/reveal.js";

test("describeText: an ordinary file here is editable and shown whole", () => {
  assert.deepEqual(describeText("a\nb\n"), { value: "a\nb\n", editable: true, note: null });
  assert.deepEqual(describeText(""), { value: "", editable: true, note: null });
});

test("describeText: a binary file has no preview", () => {
  assert.deepEqual(describeText("PK\0\x03"), { error: "Binary file · no text preview" });
});

test("describeText: a cut-off view is read-only, so a save can't drop the rest of the file", () => {
  const exact = "x".repeat(PREVIEW_LIMIT);
  assert.equal(describeText(exact).editable, true);
  const long = describeText(exact + "y");
  assert.equal(long.editable, false);
  assert.match(long.note, /too large/);
  assert.equal(long.value, exact + "\n… (file truncated)");
});

test("describeText: a file on another machine is read-only", () => {
  const r = describeText("a\n", { remote: true });
  assert.equal(r.editable, false);
  assert.match(r.note, /another machine/);
  assert.equal(r.value, "a\n");
});

test("indentOf: tabs, 2 and 4 spaces", () => {
  assert.deepEqual(indentOf("func f() {\n\tif x {\n\t\ty()\n\t}\n}\n"), { hard_tabs: true, tab_size: 4 });
  assert.deepEqual(indentOf("a:\n  b:\n    c: 1\n"), { hard_tabs: false, tab_size: 2 });
  assert.deepEqual(indentOf("def f():\n    if x:\n        y()\n"), { hard_tabs: false, tab_size: 4 });
});

test("indentOf: no indent, a lone comment space, and a few tab-led lines among spaces", () => {
  assert.deepEqual(indentOf(""), { hard_tabs: false, tab_size: 2 });
  assert.deepEqual(indentOf("a\nb\n"), { hard_tabs: false, tab_size: 2 });
  assert.deepEqual(indentOf("/**\n * doc\n */\nclass A {\n    m() {}\n}\n"), { hard_tabs: false, tab_size: 4 });
  assert.deepEqual(indentOf("a:\n  b: 1\n  c: 2\n\td: 3\n"), { hard_tabs: false, tab_size: 2 });
});

// A fake disk: write refuses unless `expected` is what's there, as writeTextFile does.
function disk(initial, { failWith } = {}) {
  const d = { text: initial, writes: [] };
  d.io = {
    write: async (path, text, expected) => {
      if (failWith) throw new Error(failWith);
      if (d.text !== expected) throw new Error("file changed");
      d.text = text; d.writes.push(path);
    },
    read: async () => d.text,
  };
  return d;
}

test("save: writes when the file is as it was read", async () => {
  const d = disk("old\n");
  assert.deepEqual(await save(d.io, "/p/a", "new\n", "old\n"), { saved: true });
  assert.equal(d.text, "new\n");
});

test("save: creates a file that wasn't there", async () => {
  const d = disk(null);
  assert.deepEqual(await save(d.io, "/p/a", "hi\n", null), { saved: true });
  assert.equal(d.text, "hi\n");
});

test("save: another writer changed the file, so it reports a conflict and leaves their text", async () => {
  const d = disk("their edit\n");
  assert.deepEqual(await save(d.io, "/p/a", "mine\n", "old\n"), { conflict: "their edit\n" });
  assert.equal(d.text, "their edit\n");
  assert.deepEqual(d.writes, []);
});

test("save: a deleted file is a conflict with no text", async () => {
  const d = disk(null);
  assert.deepEqual(await save(d.io, "/p/a", "mine\n", "old\n"), { conflict: null });
});

test("save: overwriting after a conflict uses the text just seen as the one to replace", async () => {
  const d = disk("their edit\n");
  const first = await save(d.io, "/p/a", "mine\n", "old\n");
  assert.deepEqual(await save(d.io, "/p/a", "mine\n", first.conflict), { saved: true });
  assert.equal(d.text, "mine\n");
});

test("save: the file is as it was but the write failed (permissions): that's a failure, not a conflict", async () => {
  const d = disk("old\n", { failWith: "permission denied" });
  assert.deepEqual(await save(d.io, "/p/a", "new\n", "old\n"), { failed: "permission denied" });
});

test("save: when the file can't be read either, report the write's error", async () => {
  const io = { write: async () => { throw new Error("disk full"); }, read: async () => { throw new Error("gone"); } };
  assert.deepEqual(await save(io, "/p/a", "x", "old"), { failed: "disk full" });
});

test("revealCommand: macOS selects a file in Finder and opens a folder", () => {
  assert.deepEqual(revealCommand("macos", "/Users/me/p/a b.txt", false), ["open", ["-R", "/Users/me/p/a b.txt"]]);
  assert.deepEqual(revealCommand("macos", "/Users/me/p", true), ["open", ["/Users/me/p"]]);
});

test("revealCommand: Windows uses Explorer with backslashes", () => {
  assert.deepEqual(revealCommand("windows", "C:/p/a.txt", false), ["explorer", ["/select,C:\\p\\a.txt"]]);
  assert.deepEqual(revealCommand("windows", "C:/p", true), ["explorer", ["C:\\p"]]);
});

test("revealCommand: elsewhere opens the folder", () => {
  assert.deepEqual(revealCommand("linux", "/home/me/p/a.txt", false), ["xdg-open", ["/home/me/p"]]);
  assert.deepEqual(revealCommand("linux", "/a.txt", false), ["xdg-open", ["/"]]);
  assert.deepEqual(revealCommand("linux", "/home/me/p", true), ["xdg-open", ["/home/me/p"]]);
});

test("revealLabel", () => {
  assert.equal(revealLabel("macos"), "Open in Finder");
  assert.equal(revealLabel("windows"), "Show in Explorer");
  assert.equal(revealLabel("linux"), "Show in file manager");
});
