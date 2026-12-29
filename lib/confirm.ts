/**
 * Automatic confirmation emails to the person who submitted a form.
 *
 * The forms are public, so this must not become a spam relay:
 *  - nothing the visitor typed is copied into the email, except a first name
 *    that passes a strict letters-only check;
 *  - one confirmation of each type per address per 24 hours;
 *  - at most HOURLY_CAP confirmations per hour in total.
 */
import growth from "@/content/growth-score.json";
import { logEvent } from "@/lib/db";
import { sendMail } from "@/lib/notify";
import { getSupabaseAdmin } from "@/lib/supabase";

const HOURLY_CAP = 30;
const EVENT = "email.confirmation";
const SAFE_EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const SIGN_OFF = "\n\nThe BrandBizkit team\nhttps://brandbizkit.com";
const bookingUrl = () =>
  process.env.BOOKING_URL || "https://calendar.app.google/16imfyXFjEm9phXA6";

type Kind = "general" | "ai-school" | "growth-score" | "newsletter";
type Mail = { kind: Kind; subject: string; text: string };

function firstName(name?: string): string {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  return /^\p{L}[\p{L}'-]{0,29}$/u.test(first) ? first : "there";
}

function general(hi: string): Mail {
  return {
    kind: "general",
    subject: "We got your message, thank you",
    text: `${hi}\n\nThanks for reaching out to BrandBizkit. Your message has arrived, and we'll get back to you within 2 business days.\n\nIf you'd like to add anything, just reply to this email.`,
  };
}

const LEVEL_LINES: Record<string, string> = {
  none: "You told us you're new to AI. No preparation is needed.",
  some: "You've tried a few AI tools. Be ready to show us how you use them.",
  experienced:
    "You already use several tools. Bring a real task or workflow you want to improve.",
};

function aiSchool(hi: string, level?: string): Mail {
  return {
    kind: "ai-school",
    subject: "AI School: book your assessment call",
    text: [
      hi,
      "Thanks for your interest in AI School." +
        (level && Object.hasOwn(LEVEL_LINES, level) ? ` ${LEVEL_LINES[level]}` : ""),
      "Before we design your program, we'd like to meet you and see how you work with AI today. We'll build your program around what we learn on that first call.",
      `Book your assessment call (times show in your own time zone):\n${bookingUrl()}`,
    ].join("\n\n"),
  };
}

const GRADE_LINES = [
  { min: 85, line: "You run a tight operation; automation and reach are what's left." },
  { min: 65, line: "You're ahead of most; systems and consistency are the next step." },
  { min: 40, line: "The foundations are there; the gaps are now what's holding you back." },
  { min: 0, line: "You're early, so each improvement now has a big impact." },
];

// Reads only numbers and known keys from the submitted summary; every word in
// the email comes from our own config.
function growthScore(hi: string, summary: string): Mail | null {
  const score = Number(/^Growth Score: (\d{1,3})\/100/.exec(summary)?.[1] ?? NaN);
  if (!(score >= 0 && score <= 100)) return null;
  const level = [...growth.grades].reverse().find((g) => score >= g.min) ?? growth.grades[0];
  const line = GRADE_LINES.find((g) => score >= g.min)!.line;

  const dims = growth.dimensions
    .map((d) => {
      const found = summary.split(`${d.label}: `)[1];
      return { id: d.id, label: d.label, score: found ? parseInt(found, 10) : NaN };
    })
    .filter((d) => d.score >= 0 && d.score <= 100)
    .sort((a, b) => a.score - b.score);
  const weakest = dims[0];

  const stage = /\| Stage: ([a-z]+) \|/.exec(summary)?.[1] ?? "idea";
  const kits = growth.kits as Record<string, { name: string; price: string; why: string }>;
  const kit = Object.hasOwn(kits, stage) ? kits[stage] : kits.idea;

  let offer: string;
  if (stage === "employee" || weakest?.id === "systems") {
    const why = stage === "employee" ? kits.employee.why : growth.aiAdoptionRec.why;
    offer = `We'd suggest AI School: ${why}\n\nBook an assessment call:\n${bookingUrl()}`;
  } else {
    offer = `Based on where you are, we'd suggest the ${kit.name} (${kit.price}). ${kit.why}`;
  }

  return {
    kind: "growth-score",
    subject: `Your Growth Score: ${score}/100, ${level.label}`,
    text: [
      hi,
      `You scored ${score}/100. ${line}` +
        (weakest ? ` Your biggest opportunity is ${weakest.label}.` : ""),
      offer,
      `Reply "let's talk" and we'll walk you through your results and the first fix.`,
    ].join("\n\n"),
  };
}

/** Reserve a slot first, then count, so parallel requests can't slip past. */
async function allowed(address: string, kind: Kind): Promise<boolean> {
  await logEvent(EVENT, "website", { to: address, kind });
  const db = getSupabaseAdmin();
  const since = (ms: number) => new Date(Date.now() - ms).toISOString();

  const mine = await db
    .from("events")
    .select("type", { count: "exact", head: true })
    .eq("type", EVENT)
    .eq("payload->>to", address)
    .eq("payload->>kind", kind)
    .gte("created_at", since(86_400_000));
  const all = await db
    .from("events")
    .select("type", { count: "exact", head: true })
    .eq("type", EVENT)
    .gte("created_at", since(3_600_000));
  if (mine.error || all.error) return false;
  return mine.count === 1 && (all.count ?? Infinity) <= HOURLY_CAP;
}

async function deliver(email: string, mail: Mail): Promise<void> {
  if (!process.env.SMTP_PASS || !SAFE_EMAIL.test(email)) return;
  try {
    if (!(await allowed(email.toLowerCase(), mail.kind))) return;
    await sendMail({ to: email, subject: mail.subject, text: mail.text + SIGN_OFF });
  } catch (e) {
    await logEvent("email.confirmation_failed", "website", { error: String(e) }).catch(() => {});
  }
}

export async function confirmLead(lead: {
  name: string;
  email: string;
  message?: string;
  source?: string;
  experienceLevel?: string;
}): Promise<void> {
  const hi = `Hi ${firstName(lead.name)},`;
  const mail =
    lead.source === "ai-school"
      ? aiSchool(hi, lead.experienceLevel)
      : (lead.source === "growth-score" && growthScore(hi, lead.message ?? "")) || general(hi);
  await deliver(lead.email, mail);
}

export async function confirmSubscriber(email: string): Promise<void> {
  await deliver(email, {
    kind: "newsletter",
    subject: "You're on the BrandBizkit list",
    text: "Hi there,\n\nThanks for signing up. We'll send you practical AI and business tips for small businesses.\n\nIf you didn't sign up, or want to be removed, just reply to this email.",
  });
}
