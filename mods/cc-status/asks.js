// What a blocked Claude Code agent is asking, read from its screen (`hc read <terminal> --lines 0`), and the keys that
// answer it. Pure, runnable in Node (tests/asks.test.mjs).
// parseDialog, cleanOptions, dialogId, hash and answerPlan are adapted from dg-inbox's asks.js in
// https://github.com/dobraga/herdr-mods (Apache License 2.0); see NOTICE. Kept: Claude Code's dialogs (permission
// prompts, AskUserQuestion with one or several questions, multi-select boxes, the review step), answered with an
// option's number. Left out: Antigravity's arrow-key dialogs, free-text answers, and finished turns read by a model.

const tail = (screen, n) => String(screen ?? "").replace(/\r/g, "").split("\n").slice(-n);
const clean = (l) => l.replace(/\s+$/, "");
// A rule line of box-drawing dashes, a prompt, or the status bar: where a message or dialog stops.
const RULE = /^[\s─━═\-╭╮╰╯│┌┐└┘]{8,}$/;
const OPTION = /^\s*(?:[❯>›▶●○◉◯]\s*)?(\d{1,2})[.)]\s+(.+?)\s*$/;
// Claude Code's dotted lines around a command, and its tips: not part of what's asked.
const DOTTED = /^[\s╌╍┄┅┈┉]{8,}$/;
const NOISE = (l) => DOTTED.test(l) || /^Tip:/i.test(l.trim());
// Claude Code's several-questions tab bar ("← ☐ Layout ☐ Defaults ✔ Submit →").
const TAB_BAR = /←.*[☐☒✔].*→|[☐☒✔]\s.*[☐☒✔]\s/;

/** A short stable hash (FNV-1a). */
export function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}

/**
 * The dialog at the bottom of the screen: its numbered options and the question above them, or null when there's
 * none. { kind: APPROVAL | DECISION, question, context, options: [{ n, label, current, checked, recommended, desc }],
 * multi, tabs, checkbox }. `multi`: Claude Code's several-questions dialog, answered a tab at a time (each answer
 * shows the next tab, which reads as a new dialog). `checkbox`: a multi-select, whose boxes a number toggles.
 */
export function parseDialog(screen) {
  const lines = tail(screen, 45).map(clean).map((l) => l.replace(/^\s*[│┃]\s?/, "").replace(/\s*[│┃]$/, ""));
  const isOpt = (l) => OPTION.test(l);
  const isDesc = (l) => /^\s{3,}\S/.test(l) && !RULE.test(l);
  const isGap = (l) => !l.trim() || RULE.test(l);
  let end = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (isOpt(lines[i])) { end = i; break; }
  if (end < 0) return null;
  // Walk up over options, their indented descriptions and the rule or blank lines Claude Code draws between them.
  let start = end;
  for (let i = end - 1; i >= 0; i--) {
    if (isOpt(lines[i]) || isDesc(lines[i])) { start = i; continue; }
    if (!isGap(lines[i])) break;
    let j = i;
    while (j >= 0 && isGap(lines[j])) j--;
    if (j >= 0 && (isOpt(lines[j]) || isDesc(lines[j]))) { i = j + 1; continue; }
    break;
  }
  // Options in order 1..n; a description belongs to the option above it. A stray numbered list in prose is not a dialog.
  const opts = [];
  for (let i = start; i <= end; i++) {
    const m = OPTION.exec(lines[i]);
    if (!m) { if (opts.length && !isGap(lines[i])) opts[opts.length - 1].desc = `${opts[opts.length - 1].desc ?? ""} ${lines[i].trim()}`.trim(); continue; }
    if (Number(m[1]) !== opts.length + 1) { opts.length = 0; continue; }
    opts.push({ n: Number(m[1]), label: m[2], current: /^\s*[❯›▶>]\s/.test(lines[i]) });
  }
  if (opts.length < 2) return null;
  // It must be the live prompt: the cursor on an option, or a footer such as "Enter to select" below it.
  const below = lines.slice(end + 1).join("\n");
  if (!opts.some((o) => o.current) && !/Esc to|Enter to|to select|to navigate|to cancel/i.test(below)) return null;
  let q = start - 1;
  const ctx = [];
  while (q >= 0 && ctx.length < 14) {
    if (RULE.test(lines[q])) break;
    if (lines[q].trim() && !NOISE(lines[q]) && !TAB_BAR.test(lines[q]) && !/^\s*[☐☒✔]\s/.test(lines[q])) ctx.unshift(lines[q].trim());
    q--;
  }
  const bar = lines.slice(0, start).reverse().find((l) => TAB_BAR.test(l));
  const tabs = bar ? [...bar.matchAll(/([☐☒✔])\s+(.+?)(?=\s+[☐☒✔]\s|\s*→|\s*$)/g)].map((m) => ({ label: m[2].trim(), done: m[1] !== "☐" })).filter((t) => !/^submit$/i.test(t.label)) : null;
  const real = cleanOptions(opts);
  // The last step of the several-questions dialog lists the questions with their answers ("● Q" / "→ A") above
  // Submit/Cancel: the question is whether to submit, and those pairs are the context.
  const review = ctx.findIndex((l) => /^Review your answers/i.test(l));
  if (review >= 0) {
    const pairs = ctx.slice(review + 1).filter((l) => /^[●→]/.test(l));
    return { kind: "DECISION", question: "Submit your answers?", context: pairs.join("\n"), multi: true, tabs, checkbox: false, options: real };
  }
  ctx.splice(0, Math.max(0, ctx.length - 6));
  const question = ctx.filter((l) => /\?$|^Do you|^Allow|^Would you/i.test(l)).pop() ?? ctx[ctx.length - 1] ?? "Waiting for your choice";
  const above = ctx.join(" ");
  const yesNo = real.some((o) => /^yes\b/i.test(o.label)) && real.some((o) => /^no\b/i.test(o.label));
  return {
    kind: yesNo || /permission|allow|proceed|approve/i.test(`${question} ${above}`) ? "APPROVAL" : "DECISION",
    question, context: ctx.filter((l) => l !== question).slice(-3).join("\n"),
    multi: lines.some((l) => TAB_BAR.test(l)), tabs, checkbox: real.some((o) => o.checked != null), options: real,
  };
}

// A multi-select option carries a box: "1. [ ] Café", "1. [✔] Café". `checked` is null for a plain option.
const BOX = /^\[([ ✔✓xX])\]\s*/;

// Claude Code adds its own "Type something." / "Chat about this" rows: not the agent's choices, and free text is
// answered in the terminal.
function cleanOptions(opts) {
  const own = (label) => /^(type something|chat about this|other)\.*$/i.test(label);
  return opts.map((o) => {
    const box = BOX.exec(o.label);
    return { ...o, label: o.label.replace(BOX, "").trim(), checked: box ? box[1] !== " " : null };
  }).filter((o) => !own(o.label)).map((o) => ({ n: o.n, current: o.current, checked: o.checked,
    label: o.label.replace(/\s*\(Recommended\)\s*/i, "").trim(), recommended: /\(Recommended\)/i.test(o.label), desc: o.desc ?? "" }));
}

/** A dialog's identity: the same question and options give the same id (ticking a box doesn't change it). */
export function dialogId(d) {
  return d ? hash(d.question + d.options.map((o) => o.label).join("|")) : null;
}

/**
 * The keys that give an answer: { option: n } presses its number; { checked: [n…] } (a multi-select) toggles the
 * boxes that differ from the screen, then goes on with the right arrow; { nav: "back" | "next" } moves between the
 * questions of a set.
 */
export function answerPlan(d, answer) {
  if (answer.nav) return { keys: [answer.nav === "back" ? "left" : "right"] };
  if (answer.checked) {
    const want = new Set(answer.checked);
    return { keys: [...d.options.filter((o) => want.has(o.n) !== Boolean(o.checked)).map((o) => String(o.n)), "right"] };
  }
  if (answer.option != null && d.options.some((o) => o.n === answer.option)) return { keys: [String(answer.option)] };
  return null;
}
