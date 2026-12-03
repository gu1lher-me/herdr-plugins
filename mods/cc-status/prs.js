// Open and draft pull requests you're on, for the PRs panel (shared "cc.prs"): yours, those you review, and those you
// follow. Following, on Bitbucket: you've commented on or approved it (it has no watcher list to ask); on GitHub:
// you've commented on it, or are mentioned or assigned (gh's --involves). Pure, runnable in Node (tests/prs.test.mjs);
// cc-status does the fetching.

import { reviewState } from "./bitbucket.js";

// Bitbucket has no search across a workspace: the PRs panel asks each repo changed in this many days.
export const REPO_DAYS = 60;
export const MAX_ITEMS = 60;
const ROLE_RANK = { author: 0, reviewer: 1, watching: 2 };

// A review asked of you that you haven't given yet (a draft isn't asking yet).
export const needsYou = (i) => i.role === "reviewer" && !i.yours && !i.draft;

/** fn over a list, at most n at a time. */
export async function eachLimit(list, n, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (next < list.length) await fn(list[next++]); }));
}

/** One of a Bitbucket repo's open PRs as you see it, or null when you're not on it. me: your uuid. */
export function bitbucketItem(p, me, remote) {
  const you = (p.participants ?? []).find((x) => x.user?.uuid === me);
  const author = p.author?.uuid === me;
  const reviewer = (p.reviewers ?? []).some((x) => x.uuid === me) || you?.role === "REVIEWER";
  if (!author && !reviewer && !you) return null;
  const repo = `${remote.workspace}/${remote.repo}`;
  return {
    host: "bitbucket", key: `bitbucket:${repo}#${p.id}`, repo, number: p.id, title: p.title ?? "", url: p.links?.html?.href ?? "",
    author: p.author?.display_name ?? "", draft: Boolean(p.draft), branch: p.source?.branch?.name ?? "", target: p.destination?.branch?.name ?? "",
    updated: Date.parse(p.updated_on ?? "") || 0, comments: p.comment_count ?? 0, head: p.source?.commit?.hash ?? "",
    role: author ? "author" : reviewer ? "reviewer" : "watching",
    yours: you?.state === "changes_requested" ? "changes" : you?.approved || you?.state === "approved" ? "approved" : null,
    review: reviewState(p.participants),
  };
}

/**
 * GitHub: the results of gh's searches (--json number,title,url,repository,author,isDraft,updatedAt,commentsCount)
 * joined into one item per PR, the first list a PR is in giving its role. requested: a review asked of you and not
 * given yet; reviewed: one you've given.
 */
export function githubItems({ author = [], requested = [], reviewed = [], involved = [] }) {
  const out = new Map();
  const add = (list, role, yours = null) => {
    for (const x of list ?? []) {
      if (!x?.url || out.has(x.url)) continue;
      const repo = x.repository?.nameWithOwner ?? "";
      out.set(x.url, {
        host: "github", key: `github:${repo}#${x.number}`, repo, number: x.number, title: x.title ?? "", url: x.url,
        author: x.author?.login ?? "", draft: Boolean(x.isDraft), branch: "", target: "", updated: Date.parse(x.updatedAt ?? "") || 0,
        comments: x.commentsCount ?? 0, head: "", role, yours, review: "",
      });
    }
  };
  add(author, "author");
  add(requested, "reviewer");
  add(reviewed, "reviewer", "reviewed");
  add(involved, "watching");
  return [...out.values()];
}

/** Your latest review on a GitHub PR (gh pr view --json latestReviews): approved, changes, reviewed, or null. */
export function githubYours(latestReviews, login) {
  const r = (latestReviews ?? []).find((x) => x.author?.login === login);
  return !r ? null : r.state === "APPROVED" ? "approved" : r.state === "CHANGES_REQUESTED" ? "changes" : "reviewed";
}

/**
 * Builds carried over from the last check when the PR's head commit hasn't moved and they had finished; returns the
 * items still to ask about.
 */
export function carryBuilds(items, prevItems) {
  const old = new Map((prevItems ?? []).map((i) => [i.key, i]));
  const ask = [];
  for (const i of items) {
    const o = old.get(i.key);
    if (o?.head && o.head === i.head && o.ci && o.ci !== "pending") Object.assign(i, { ci: o.ci, failed: o.failed ?? [] });
    else ask.push(i);
  }
  return ask;
}

/** Yours first, then reviews (those waiting on you on top), then the ones you follow; newest first within each. */
export function sortItems(items) {
  return [...items].sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role] || needsYou(b) - needsYou(a) || b.updated - a.updated)
    .slice(0, MAX_ITEMS);
}
