/**
 * Emails new form leads to the site mailbox over Hostinger SMTP.
 * Does nothing until SMTP_PASS is set. A failed send never fails the form:
 * the lead is already saved in Supabase, and the failure is logged.
 */
import nodemailer from "nodemailer";
import { logEvent } from "@/lib/db";

function mailbox() {
  return process.env.SMTP_USER || "hello@brandbizkit.com";
}

/** Send from the site mailbox. Throws on failure; needs SMTP_PASS. */
export async function sendMail(mail: {
  to: string;
  subject: string;
  text: string;
  replyTo?: { name: string; address: string };
}): Promise<void> {
  const user = mailbox();
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtp.hostinger.com",
    port: 465,
    secure: true,
    auth: { user, pass: process.env.SMTP_PASS },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
  });
  await transport.sendMail({
    from: { name: "BrandBizkit", address: user },
    ...mail,
    to: { name: "", address: mail.to },
  });
}

export async function emailLead(lead: {
  name: string;
  email: string;
  phone?: string;
  message?: string;
  source?: string;
  pagePath?: string;
  experienceLevel?: string;
}): Promise<void> {
  if (!process.env.SMTP_PASS) return;

  try {
    const oneLine = (v: string) => v.replace(/[\r\n]+/g, " ").slice(0, 120);
    await sendMail({
      to: process.env.LEAD_NOTIFY_TO || mailbox(),
      replyTo: { name: oneLine(lead.name), address: lead.email },
      subject: `New website lead: ${oneLine(lead.name)} (${oneLine(lead.source ?? "website")})`,
      text: [
        `Name: ${lead.name}`,
        `Email: ${lead.email}`,
        `Phone: ${lead.phone ?? "-"}`,
        `Form: ${lead.source ?? "website"}`,
        `Page: ${lead.pagePath ?? "-"}`,
        `AI experience: ${lead.experienceLevel ?? "-"}`,
        "",
        "Message:",
        lead.message ?? "(no message)",
      ].join("\n"),
    });
  } catch (e) {
    await logEvent("lead.email_failed", "website", { error: String(e) }).catch(() => {});
  }
}
