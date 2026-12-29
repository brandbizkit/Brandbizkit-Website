/**
 * Emails new form leads to the site mailbox over Hostinger SMTP.
 * Does nothing until SMTP_PASS is set. A failed send never fails the form:
 * the lead is already saved in Supabase, and the failure is logged.
 */
import nodemailer from "nodemailer";
import { logEvent } from "@/lib/db";

export async function emailLead(lead: {
  name: string;
  email: string;
  phone?: string;
  message?: string;
  source?: string;
  pagePath?: string;
  experienceLevel?: string;
}): Promise<void> {
  const pass = process.env.SMTP_PASS;
  if (!pass) return;
  const user = process.env.SMTP_USER || "hello@brandbizkit.com";

  try {
    const transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "smtp.hostinger.com",
      port: 465,
      secure: true,
      auth: { user, pass },
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 10000,
    });
    const oneLine = (v: string) => v.replace(/[\r\n]+/g, " ").slice(0, 120);
    await transport.sendMail({
      from: { name: "BrandBizkit website", address: user },
      to: process.env.LEAD_NOTIFY_TO || user,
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
