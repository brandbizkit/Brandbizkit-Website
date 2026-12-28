import { NextRequest, NextResponse } from "next/server";
import { logEvent } from "@/lib/db";
import { githubConfigured } from "@/lib/github";
import { publishNextDraft } from "@/lib/publish-queue";

export const dynamic = "force-dynamic";

// Vercel Cron sends `Authorization: Bearer $CRON_SECRET` when that env var is
// set — then it is required. If it is unset, fall back to Vercel's cron
// user-agent, but never allow ?force=1 (the 5-day gap guard still applies, so
// a spoofed call can publish at most one queued article per 5 days).
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const viaSecret = !!secret && req.headers.get("authorization") === `Bearer ${secret}`;
  const viaVercelCron = !secret && (req.headers.get("user-agent") ?? "").startsWith("vercel-cron/");
  if (!viaSecret && !viaVercelCron) {
    return NextResponse.json({ success: false, message: "Unauthorized." }, { status: 401 });
  }
  if (!githubConfigured()) {
    return NextResponse.json({ success: false, message: "GITHUB_TOKEN not set." }, { status: 503 });
  }
  try {
    const force = viaSecret && req.nextUrl.searchParams.get("force") === "1";
    const result = await publishNextDraft({ force });
    if ("published" in result) await logEvent("draft.auto_published", "cron", { slug: result.published });
    return NextResponse.json({ success: true, ...result });
  } catch (e) {
    await logEvent("draft.auto_publish_failed", "cron", { error: String(e) }).catch(() => {});
    return NextResponse.json({ success: false, message: String(e) }, { status: 500 });
  }
}
