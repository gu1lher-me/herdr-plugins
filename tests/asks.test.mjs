// node --test tests/
// Adapted from dg-inbox's tests in https://github.com/dobraga/herdr-mods (Apache License 2.0); see NOTICE.
// The fixtures are real Claude Code screens from there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseDialog, dialogId, answerPlan } from "../mods/cc-status/asks.js";

const fx = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8");

const PERMISSION = `
● Bash(rm -rf build)
  ⎿  Running…

╭──────────────────────────────────────────────────────────────╮
│ Bash command                                                  │
│                                                               │
│   rm -rf build                                                │
│   Remove the build folder                                     │
│                                                               │
│ Do you want to proceed?                                       │
│ ❯ 1. Yes                                                      │
│   2. Yes, and don't ask again for rm commands                 │
│   3. No, and tell Claude what to do differently (esc)         │
╰──────────────────────────────────────────────────────────────╯
`;

const CHOICE = `
● Which approach do you prefer?

 Which layout should the inbox use?
 ❯ 1. Side panel (Recommended)
   2. Own tab
   3. Overlay

 Enter to select · ↑/↓ to navigate · Esc to cancel
`;

const MULTI = `
 ←  ☐ Layout  ☐ Defaults  ✔ Submit  →

 Which layout?
 ❯ 1. Panel
   2. Tab

 Enter to select · Esc to cancel
`;

test("a permission prompt is an APPROVAL with its options and the command above it", () => {
  const d = parseDialog(PERMISSION.replace(/[│╭╮╰╯─]/g, " "));
  assert.equal(d.kind, "APPROVAL");
  assert.match(d.question, /proceed/);
  assert.deepEqual(d.options.map((o) => o.label), ["Yes", "Yes, and don't ask again for rm commands", "No, and tell Claude what to do differently (esc)"]);
  assert.match(d.context, /rm -rf build/);
  assert.equal(d.multi, false);
  assert.equal(d.checkbox, false);
});

test("a choice is a DECISION and marks the recommended option", () => {
  const d = parseDialog(CHOICE);
  assert.equal(d.kind, "DECISION");
  assert.match(d.question, /layout/i);
  assert.deepEqual(d.options.map((o) => [o.label, o.recommended]), [["Side panel", true], ["Own tab", false], ["Overlay", false]]);
});

test("several questions: flagged multi, read as the current tab, without the tab bar", () => {
  const d = parseDialog(MULTI);
  assert.equal(d.multi, true);
  assert.equal(d.question, "Which layout?");
  assert.equal(d.context, "");
  assert.deepEqual(d.options.map((o) => o.label), ["Panel", "Tab"]);
  assert.deepEqual(d.tabs, [{ label: "Layout", done: false }, { label: "Defaults", done: false }]);
});

test("the review step asks to submit, with the answers as context", () => {
  const d = parseDialog(`
 ←  ✔ Card  ☒ Second  ✔ Submit  →

 Review your answers

  ● What does the card show?
    → Card with options
  ● Second question

 Ready to submit your answers?

 ❯ 1. Submit answers
   2. Cancel

 Enter to select · Tab/Arrow keys to navigate · Esc to cancel
`);
  assert.equal(d.question, "Submit your answers?");
  assert.equal(d.multi, true);
  assert.equal(d.context, "● What does the card show?\n→ Card with options\n● Second question");
  assert.deepEqual(d.options.map((o) => o.label), ["Submit answers", "Cancel"]);
});

test("a numbered list in prose, or a finished dialog without its prompt, is not a dialog", () => {
  assert.equal(parseDialog("● Steps:\n  1. one\n  2. two\n\n❯ \n"), null);
  assert.equal(parseDialog("  1. Yes\n  2. No\n\n● Done.\n"), null);
  assert.equal(parseDialog(""), null);
});

test("the real AskUserQuestion screen: rules between options, descriptions, Claude Code's own rows dropped", () => {
  const d = parseDialog(fx("askuserquestion.txt"));
  assert.equal(d.kind, "DECISION");
  assert.equal(d.multi, false);
  assert.match(d.question, /Teste do Inbox/);
  assert.deepEqual(d.options.map((o) => o.label), ["Responder pelo card", "Responder no terminal", "Cancelar o teste"]);
  assert.equal(d.options[0].recommended, true);
  assert.match(d.options[0].desc, /Clique nesta/);
});

test("a multi-select reads its boxes; ticking one is still the same dialog", () => {
  const d = parseDialog(fx("multiselect.txt"));
  assert.equal(d.checkbox, true);
  assert.deepEqual(d.options.map((o) => [o.n, o.label, o.checked]), [[1, "Café", true], [2, "Chá", false], [3, "Água", false]]);
  assert.deepEqual(d.tabs, [{ label: "Bebidas", done: true }, { label: "Única", done: false }]);
  assert.equal(d.question, "Quais bebidas você toma no dia? (marque várias, no terminal)");
  assert.equal(dialogId(d), dialogId(parseDialog(fx("multiselect-empty.txt"))));
});

test("dialogId: the same dialog read twice matches; the next question doesn't", () => {
  assert.equal(dialogId(parseDialog(CHOICE)), dialogId(parseDialog(CHOICE)));
  assert.notEqual(dialogId(parseDialog(CHOICE)), dialogId(parseDialog(CHOICE.replace("Own tab", "Own window"))));
  assert.equal(dialogId(null), null);
});

test("answerPlan: an option's number, boxes that differ then on, moves between questions", () => {
  const d = parseDialog(fx("multiselect.txt"));
  assert.deepEqual(answerPlan(parseDialog(CHOICE), { option: 2 }), { keys: ["2"] });
  assert.equal(answerPlan(parseDialog(CHOICE), { option: 9 }), null);
  assert.deepEqual(answerPlan(d, { checked: [1, 3] }), { keys: ["3", "right"] }); // Café is already ticked
  assert.deepEqual(answerPlan(d, { checked: [2] }), { keys: ["1", "2", "right"] });
  assert.deepEqual(answerPlan(d, { nav: "back" }), { keys: ["left"] });
  assert.deepEqual(answerPlan(d, { nav: "next" }), { keys: ["right"] });
});

test("today's Claude Code permission prompt: the command as context, without its dotted lines or tip", () => {
  const d = parseDialog(fx("permission.txt"));
  assert.equal(d.kind, "APPROVAL");
  assert.equal(d.question, "Do you want to proceed?");
  assert.equal(d.context, "Bash command\nCreate the test file at /tmp/cc-inbox-perm-test\ntouch /tmp/cc-inbox-perm-test");
  assert.deepEqual(d.options.map((o) => o.n), [1, 2, 3, 4]);
  assert.equal(d.options[3].label, "No");
});

test("today's AskUserQuestion screen", () => {
  const d = parseDialog(fx("askuserquestion-2.txt"));
  assert.equal(d.kind, "DECISION");
  assert.equal(d.question, "Which colour should the test use?");
  assert.deepEqual(d.options.map((o) => [o.label, o.recommended, o.desc]), [["Red", true, "Use red for the test."], ["Green", false, "Use green for the test."], ["Blue", false, "Use blue for the test."]]);
});
