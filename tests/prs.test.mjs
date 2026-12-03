// node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { bitbucketItem, githubItems, githubYours, carryBuilds, sortItems, needsYou, eachLimit } from "../mods/cc-status/prs.js";

const ME = "{me}", REMOTE = { workspace: "acme", repo: "api" };
const pr = (over = {}) => ({
  id: 7, title: "Retry webhooks", draft: false, updated_on: "2026-12-01T10:00:00Z", comment_count: 2,
  links: { html: { href: "https://bitbucket.org/acme/api/pull-requests/7" } }, author: { uuid: "{ana}", display_name: "Ana" },
  source: { branch: { name: "eng-1-retry" }, commit: { hash: "abc" } }, destination: { branch: { name: "main" } },
  reviewers: [], participants: [], ...over,
});

test("Bitbucket: yours, one you review, one you follow, and one you're not on", () => {
  const mine = bitbucketItem(pr({ author: { uuid: ME, display_name: "Me" } }), ME, REMOTE);
  assert.equal(mine.role, "author");
  assert.equal(mine.key, "bitbucket:acme/api#7");
  assert.deepEqual([mine.branch, mine.target, mine.head, mine.updated], ["eng-1-retry", "main", "abc", Date.parse("2026-12-01T10:00:00Z")]);

  const review = bitbucketItem(pr({ reviewers: [{ uuid: ME }], participants: [{ role: "REVIEWER", user: { uuid: ME }, approved: false, state: null }] }), ME, REMOTE);
  assert.deepEqual([review.role, review.yours, needsYou(review)], ["reviewer", null, true]);

  const approved = bitbucketItem(pr({ participants: [{ role: "REVIEWER", user: { uuid: ME }, approved: true, state: "approved" }] }), ME, REMOTE);
  assert.deepEqual([approved.role, approved.yours, needsYou(approved)], ["reviewer", "approved", false]);

  const changes = bitbucketItem(pr({ participants: [{ role: "REVIEWER", user: { uuid: ME }, approved: false, state: "changes_requested" }] }), ME, REMOTE);
  assert.equal(changes.yours, "changes");

  const follow = bitbucketItem(pr({ participants: [{ role: "PARTICIPANT", user: { uuid: ME }, approved: false, state: null }] }), ME, REMOTE);
  assert.equal(follow.role, "watching");

  assert.equal(bitbucketItem(pr({ participants: [{ role: "PARTICIPANT", user: { uuid: "{bo}" } }] }), ME, REMOTE), null);
});

test("a draft you review isn't waiting on you yet", () => {
  const d = bitbucketItem(pr({ draft: true, reviewers: [{ uuid: ME }] }), ME, REMOTE);
  assert.equal(d.draft, true);
  assert.equal(needsYou(d), false);
});

test("GitHub: one item per PR, the first search it's in giving its role", () => {
  const x = (n, extra = {}) => ({ number: n, title: `PR ${n}`, url: `https://github.com/acme/api/pull/${n}`, repository: { nameWithOwner: "acme/api" },
    author: { login: "ana" }, isDraft: false, updatedAt: "2026-12-01T10:00:00Z", commentsCount: 1, ...extra });
  const items = githubItems({ author: [x(1)], requested: [x(2)], reviewed: [x(2), x(3)], involved: [x(1), x(3), x(4, { isDraft: true })] });
  assert.deepEqual(items.map((i) => [i.number, i.role, i.yours]), [[1, "author", null], [2, "reviewer", null], [3, "reviewer", "reviewed"], [4, "watching", null]]);
  assert.equal(items[3].draft, true);
  assert.equal(items[0].key, "github:acme/api#1");
});

test("GitHub: your latest review", () => {
  const reviews = [{ author: { login: "bo" }, state: "APPROVED" }, { author: { login: "me" }, state: "CHANGES_REQUESTED" }];
  assert.equal(githubYours(reviews, "me"), "changes");
  assert.equal(githubYours([{ author: { login: "me" }, state: "COMMENTED" }], "me"), "reviewed");
  assert.equal(githubYours(reviews, "cy"), null);
});

test("builds carry over while the head commit stays and they had finished", () => {
  const prev = [{ key: "a", head: "1", ci: "pass", failed: [] }, { key: "b", head: "1", ci: "pending", failed: [] }, { key: "c", head: "1", ci: "fail", failed: [{ name: "lint" }] }];
  const items = [{ key: "a", head: "1" }, { key: "b", head: "1" }, { key: "c", head: "2" }, { key: "d", head: "1" }];
  assert.deepEqual(carryBuilds(items, prev).map((i) => i.key), ["b", "c", "d"]);
  assert.equal(items[0].ci, "pass");
});

test("order: yours, then reviews waiting on you, then the rest, newest first", () => {
  const items = [
    { key: "w", role: "watching", updated: 9 }, { key: "r-done", role: "reviewer", yours: "approved", updated: 8 },
    { key: "r-wait", role: "reviewer", yours: null, updated: 1 }, { key: "m-old", role: "author", updated: 1 }, { key: "m-new", role: "author", updated: 5 },
  ];
  assert.deepEqual(sortItems(items).map((i) => i.key), ["m-new", "m-old", "r-wait", "r-done", "w"]);
});

test("eachLimit runs everything, n at a time", async () => {
  let now = 0, most = 0;
  const seen = [];
  await eachLimit([1, 2, 3, 4, 5], 2, async (n) => { now++; most = Math.max(most, now); await new Promise((r) => setTimeout(r, 5)); seen.push(n); now--; });
  assert.equal(most, 2);
  assert.deepEqual(seen.sort(), [1, 2, 3, 4, 5]);
  await eachLimit([], 3, async () => assert.fail());
});
