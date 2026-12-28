/**
 * Drop-schedule publisher. Articles waiting in content/drafts/ form a queue;
 * each call publishes the next one (lowest frontmatter `order`, then oldest
 * `date`) by committing it to GitHub as content/posts/<slug>.md stamped with
 * today's date. Called weekly by Vercel Cron (/api/cron/publish-next).
 * The writer agent keeps adding drafts; the queue simply drains in order.
 */
import matter from "gray-matter";
import { commitFiles, getRepoFile, listRepoDir } from "@/lib/github";

const MIN_GAP_DAYS = 5;

export type PublishResult =
  | { published: string }
  | { skipped: string };

export async function publishNextDraft(opts?: { force?: boolean }): Promise<PublishResult> {
  const today = new Date().toISOString().slice(0, 10);

  const drafts = (await listRepoDir("content/drafts")).filter((f) => f.endsWith(".md"));
  if (!drafts.length) return { skipped: "queue empty" };

  if (!opts?.force) {
    const posts = (await listRepoDir("content/posts")).filter((f) => f.endsWith(".md"));
    let newest = "";
    for (const f of posts) {
      const file = await getRepoFile(`content/posts/${f}`);
      const d = file ? String(matter(file.text).data.date ?? "") : "";
      if (d > newest) newest = d;
    }
    if (newest) {
      const days = (Date.parse(today) - Date.parse(newest)) / 86400000;
      if (days < MIN_GAP_DAYS) return { skipped: `last post ${newest} is under ${MIN_GAP_DAYS} days old` };
    }
  }

  const loaded = [];
  for (const f of drafts) {
    const file = await getRepoFile(`content/drafts/${f}`);
    if (!file) continue;
    const { data } = matter(file.text);
    loaded.push({
      slug: f.replace(/\.md$/, ""),
      raw: file.text,
      order: typeof data.order === "number" ? data.order : 1000,
      date: String(data.date ?? "9999"),
    });
  }
  loaded.sort((a, b) => a.order - b.order || a.date.localeCompare(b.date));
  const next = loaded[0];
  if (!next) return { skipped: "queue empty" };

  const { data, content } = matter(next.raw);
  data.date = today;
  delete data.order;
  await commitFiles(`Auto-publish: ${next.slug}`, [
    { path: `content/posts/${next.slug}.md`, content: matter.stringify(content, data) },
    { path: `content/drafts/${next.slug}.md`, delete: true },
  ]);
  return { published: next.slug };
}
