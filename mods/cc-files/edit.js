// The rules behind editing a file in the Files panel. No Herdr imports, so tests/files.test.mjs can run them.

// The viewer shows at most this many characters of a file.
export const PREVIEW_LIMIT = 400000;

// What the viewer does with a file's text: the value to show and whether it may be edited. A save writes what the
// editor holds, so a view cut short must stay read-only: saving it would drop the rest of the file. A file on another
// machine is read-only too, because writeTextFile only writes here.
export function describeText(text, { remote = false } = {}) {
  if (text.includes("\0")) return { error: "Binary file · no text preview" };
  const cut = text.length > PREVIEW_LIMIT;
  return {
    value: cut ? text.slice(0, PREVIEW_LIMIT) + "\n… (file truncated)" : text,
    editable: !remote && !cut,
    note: remote ? "Read-only: this file is on another machine" : cut ? "Read-only: too large to edit here" : null,
  };
}

// The file's own indent, so Tab doesn't mix styles into it: tabs when they lead more lines than spaces do, else
// 4 spaces when lines indent by 4 and none by 2 (a ` * ` comment's single space doesn't count), else 2.
export function indentOf(text) {
  let tabs = 0, spaces = 0, two = 0, four = 0;
  for (const line of text.slice(0, 100000).split("\n")) {
    if (line.startsWith("\t")) { tabs++; continue; }
    const n = line.length - line.trimStart().length;
    if (!line.trim() || n < 2) continue;
    spaces++;
    if (n === 2) two++;
    if (n === 4) four++;
  }
  if (tabs > spaces) return { hard_tabs: true, tab_size: 4 };
  return { hard_tabs: false, tab_size: four > 0 && two === 0 ? 4 : 2 };
}

// Writes `text` over `disk` (what was read when the file opened; null for a file that isn't there yet).
// Herdr's write refuses when the file no longer matches `disk`, but doesn't say why a write failed, so after a
// refusal we read the file again: other text (or none) is a conflict, the same text is some other failure.
//   { saved: true } | { conflict: <the file's text now, null if it's gone> } | { failed: <message> }
export async function save({ write, read }, path, text, disk) {
  try {
    await write(path, text, disk);
    return { saved: true };
  } catch (error) {
    const now = await read(path).then(t => t, () => undefined);
    if (now !== undefined && now !== disk) return { conflict: now };
    return { failed: String(error?.message ?? error) };
  }
}
