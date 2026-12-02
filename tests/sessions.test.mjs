// node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { isClaude, parseSession, projectDir, lastModel, modelLabel } from "../mods/cc-status/sessions.js";

test("isClaude: Claude Code in front of the shell", () => {
  // As `hc get` reports it: the process title is Claude Code's version, argv[0] is the command.
  assert.equal(isClaude({ pid: 49550, foreground: { argv: ["claude"], name: "2.1.333", pid: 78769 } }), true);
  assert.equal(isClaude({ pid: 1, foreground: { argv: ["/opt/homebrew/bin/claude", "--resume", "x"], name: "x", pid: 2 } }), true);
});

test("isClaude: a bare shell or another program", () => {
  assert.equal(isClaude({ pid: 5, foreground: { argv: ["-zsh"], name: "zsh", pid: 5 } }), false);
  assert.equal(isClaude({ pid: 5, foreground: { argv: ["codex"], name: "codex", pid: 6 } }), false);
  assert.equal(isClaude({ pid: 5 }), false);
  assert.equal(isClaude(null), false);
});

test("parseSession", () => {
  assert.deepEqual(parseSession('{"pid":1,"sessionId":"abc","cwd":"/x/y","status":"busy"}'), { sessionId: "abc", cwd: "/x/y" });
  assert.deepEqual(parseSession('{"sessionId":"abc"}'), { sessionId: "abc", cwd: null });
  assert.equal(parseSession('{"cwd":"/x"}'), null);
  assert.equal(parseSession("not json"), null);
});

test("projectDir dashes every non-alphanumeric character", () => {
  assert.equal(projectDir("/Users/me/Projects/herdr-plugins"), "-Users-me-Projects-herdr-plugins");
  assert.equal(projectDir("/a/b.c_d e"), "-a-b-c-d-e");
});

const line = (o) => JSON.stringify(o);

test("lastModel: the last main reply wins", () => {
  const text = [
    line({ type: "user", message: { content: "hi" } }),
    line({ type: "assistant", isSidechain: false, message: { model: "claude-sonnet-5-5" } }),
    line({ type: "assistant", isSidechain: false, message: { model: "claude-opus-5-5" } }),
    "",
  ].join("\n");
  assert.equal(lastModel(text), "claude-opus-5-5");
});

test("lastModel: skips sub-agents, synthetic messages and a cut first line", () => {
  const text = [
    '"model":"claude-haiku-5-5"}} cut off', // the start of a tail read lands mid-line
    line({ type: "assistant", message: { model: "claude-sonnet-5-5" } }),
    line({ type: "assistant", isSidechain: true, message: { model: "claude-haiku-5-5" } }),
    line({ type: "assistant", message: { model: "<synthetic>" } }),
  ].join("\n");
  assert.equal(lastModel(text), "claude-sonnet-5-5");
});

test("lastModel: none yet", () => {
  assert.equal(lastModel(line({ type: "user", message: { content: "x" } })), null);
  assert.equal(lastModel(""), null);
});

test("modelLabel", () => {
  assert.equal(modelLabel("claude-opus-5-5"), "Opus 5.5");
  assert.equal(modelLabel("claude-fable-5-2"), "Fable 5.2");
  assert.equal(modelLabel("claude-sonnet-4-5-20250929"), "Sonnet 4.5");
  assert.equal(modelLabel("claude-opus-4-20250514"), "Opus 4");
  assert.equal(modelLabel("claude-3-5-sonnet-20241022"), "Sonnet 3.5");
  assert.equal(modelLabel("claude-opus-5-5[1m]"), "Opus 5.5");
  assert.equal(modelLabel("gpt-5"), "gpt-5");
  assert.equal(modelLabel(null), null);
});
