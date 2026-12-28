import { NextRequest, NextResponse } from "next/server";
import { logEvent } from "@/lib/db";
import { githubConfigured } from "@/lib/github";
import { publishNextDraft } from "@/lib/publish-queue";

export const dynamic = "force-dynamic";

// Vercel Cron sends `Authorization: Bearer $CRON_SECRET`. Unlike keep-alive,
// this route writes to the repo, so it refuses to run without a secret.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ success: false, message: "Unauthorized." }, { status: 401 });
  }
  if (!githubConfigured()) {
    return NextResponse.json({ success: false, message: "GITHUB_TOKEN not set." }, { status: 503 });
  }
  try {
    const force = req.nextUrl.searchParams.get("force") === "1";
    const result = await publishNextDraft({ force });
    if ("published" in result) await logEvent("draft.auto_published", "cron", { slug: result.published });
    return NextResponse.json({ success: true, ...result });
  } catch (e) {
    await logEvent("draft.auto_publish_failed", "cron", { error: String(e) }).catch(() => {});
    return NextResponse.json({ success: false, message: String(e) }, { status: 500 });
  }
}
