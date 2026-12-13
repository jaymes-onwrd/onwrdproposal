import cron from "node-cron";
import {
  runCrawler,
  seedDefaultSources,
  seedDefaultSearchProfiles,
} from "./index.js";
import { Resend } from "resend";
import { db } from "@workspace/db";
import {
  discoveredTendersTable,
  tenderDigestSettingsTable,
  intakeDraftsTable,
} from "@workspace/db";
import { eq, gte, and, lt, desc } from "drizzle-orm";

async function getDigestRecipients(): Promise<{
  emails: string[];
  enabled: boolean;
}> {
  try {
    const [settings] = await db
      .select()
      .from(tenderDigestSettingsTable)
      .limit(1);
    if (settings) {
      return { emails: JSON.parse(settings.emails), enabled: settings.enabled };
    }
  } catch {
    // fallback to env var
  }
  const envEmail = process.env.DIGEST_EMAIL;
  return { emails: envEmail ? [envEmail] : [], enabled: true };
}

export async function sendDigestEmail(windowDays = 7): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return false;

  const { emails, enabled } = await getDigestRecipients();
  if (!enabled || emails.length === 0) return false;

  try {
    const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
    const newTenders = await db
      .select()
      .from(discoveredTendersTable)
      .where(
        and(
          gte(discoveredTendersTable.createdAt, since),
          eq(discoveredTendersTable.status, "new"),
        ),
      )
      .orderBy(desc(discoveredTendersTable.fitScore));

    const pursue = newTenders
      .filter((t) => t.recommendation === "PURSUE")
      .slice(0, 3);
    const consider = newTenders
      .filter((t) => t.recommendation === "CONSIDER")
      .slice(0, Math.max(0, 3 - pursue.length));

    if (newTenders.length === 0) return false;

    const appBase =
      process.env.APP_URL ??
      (process.env.REPLIT_DEV_DOMAIN
        ? `https://${process.env.REPLIT_DEV_DOMAIN}/proposal-generator`
        : "");
    const inboxUrl = `${appBase}/inbox`;

    const escapeHtml = (value: unknown) =>
      String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
    const rows = (list: typeof newTenders) =>
      list
        .map(
          (t) => `<tr>
              <td style="padding:8px;border-bottom:1px solid #222">
                ${
                  t.url
                    ? `<a href="${escapeHtml(t.url)}" style="color:#fff;text-decoration:none"><strong>${escapeHtml(t.title)}</strong> <span style="color:#555;font-size:11px">↗</span></a>`
                    : `<strong>${escapeHtml(t.title)}</strong>`
                }
                <div style="color:#888;font-size:12px;margin-top:5px">${escapeHtml(t.scoringReasoning ?? "Review the source notice to confirm eligibility and scope.")}</div>
              </td>
              <td style="padding:8px;border-bottom:1px solid #222">${escapeHtml(t.organization)}${t.country ? `<div style="color:#666;font-size:11px">${escapeHtml(t.country)}</div>` : ""}</td>
              <td style="padding:8px;border-bottom:1px solid #222">${t.fitScore ?? "–"}</td>
              <td style="padding:8px;border-bottom:1px solid #222">${t.deadline ? new Date(t.deadline).toLocaleDateString() : "–"}</td>
            </tr>`,
        )
        .join("");

    const html = `
<div style="font-family:sans-serif;max-width:700px;margin:0 auto;color:#fff;background:#0a0a0a;padding:32px">
  <img src="https://onwrdadvisors.com/wp-content/uploads/2024/01/onwrd-logo-white.png" style="height:40px;margin-bottom:24px" alt="ONWRD"/>
  <h2 style="color:#fff;margin-bottom:4px">Tender Intelligence Digest</h2>
  <p style="color:#888;margin-top:0">${new Date().toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" })}</p>
  <p><strong>${newTenders.length}</strong> opportunities discovered in the last ${windowDays} days. The three strongest are below.</p>

  ${
    pursue.length > 0
      ? `
  <h3 style="color:#4ade80;margin-top:24px">🔥 Pursue (${pursue.length})</h3>
  <table style="width:100%;border-collapse:collapse;font-size:14px">
    <thead><tr style="color:#888">
      <th style="text-align:left;padding:8px">Title</th>
      <th style="text-align:left;padding:8px">Organisation</th>
      <th style="text-align:left;padding:8px">Score</th>
      <th style="text-align:left;padding:8px">Deadline</th>
    </tr></thead>
    <tbody>${rows(pursue)}</tbody>
  </table>`
      : ""
  }

  ${
    consider.length > 0
      ? `
  <h3 style="color:#facc15;margin-top:24px">⚡ Consider (${consider.length})</h3>
  <table style="width:100%;border-collapse:collapse;font-size:14px">
    <thead><tr style="color:#888">
      <th style="text-align:left;padding:8px">Title</th>
      <th style="text-align:left;padding:8px">Organisation</th>
      <th style="text-align:left;padding:8px">Score</th>
      <th style="text-align:left;padding:8px">Deadline</th>
    </tr></thead>
    <tbody>${rows(consider)}</tbody>
  </table>`
      : ""
  }

  ${
    appBase
      ? `
  <div style="margin-top:32px;text-align:center">
    <a href="${inboxUrl}" style="display:inline-block;background:#fff;color:#000;font-weight:600;font-size:14px;padding:12px 28px;border-radius:6px;text-decoration:none">Open Tender Inbox →</a>
  </div>`
      : ""
  }

  <div style="margin-top:16px;padding:20px;background:#111;border-radius:8px;border:1px solid #222">
    <p style="color:#888;font-size:13px;margin:0 0 12px">Share with a prospective client</p>
    <a href="https://proposals.onwrdadvisors.com/intake" style="display:inline-block;background:#0000FF;color:#fff;font-weight:600;font-size:14px;padding:12px 28px;border-radius:6px;text-decoration:none">Start a Client Proposal →</a>
    <p style="color:#555;font-size:11px;margin:10px 0 0">proposals.onwrdadvisors.com/intake</p>
  </div>

  <p style="margin-top:32px;color:#555;font-size:12px">ONWRD Proposal Desk — automated tender intelligence</p>
</div>`;

    const fromAddress =
      process.env.RESEND_FROM ?? "ONWRD Tender Desk <onboarding@resend.dev>";
    const resend = new Resend(apiKey);

    const { error } = await resend.emails.send({
      from: fromAddress,
      to: emails,
      subject: `[ONWRD] Weekly RFP shortlist — ${pursue.length} pursue, ${consider.length} consider`,
      html,
    });

    if (error) {
      console.error("[digest email] Resend error:", error);
      return false;
    } else {
      console.log(
        `[digest email] Sent to ${emails.length} recipient(s): ${emails.join(", ")}`,
      );
      return true;
    }
  } catch (err) {
    console.error("[digest email] failed:", err);
    return false;
  }
}

export async function startScheduler(): Promise<void> {
  await seedDefaultSources();
  await seedDefaultSearchProfiles();

  cron.schedule("0 6 * * *", async () => {
    console.log("[tender-cron] Starting daily crawl…");
    try {
      const result = await runCrawler();
      console.log(
        `[tender-cron] Done. ${result.newItems} new. ` +
          `AI calls: ${result.aiCallCount}, fallbacks: ${result.aiFallbackCount}` +
          `${result.quotaErrorHit ? " ⚠ quota error — circuit opened" : ""}`,
      );
    } catch (err) {
      if (err instanceof Error && err.message.includes("already in progress")) {
        console.warn("[tender-cron] Skipped — crawl already running.");
      } else {
        console.error("[tender-cron] Crawl failed:", err);
      }
    }
  });

  // Monday morning: one concise, ranked decision brief from the prior week.
  cron.schedule("0 7 * * 1", async () => {
    await sendDigestEmail(7);
  });

  // Hourly: mark intake drafts as abandoned if not converted within 24 hours
  cron.schedule("0 * * * *", async () => {
    try {
      const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const abandoned = await db
        .update(intakeDraftsTable)
        .set({ status: "draft_abandoned", updatedAt: new Date() })
        .where(
          and(
            eq(intakeDraftsTable.status, "draft"),
            lt(intakeDraftsTable.updatedAt, cutoff),
          ),
        )
        .returning({ id: intakeDraftsTable.id });
      if (abandoned.length > 0) {
        console.log(
          `[intake-cron] Marked ${abandoned.length} draft(s) as abandoned.`,
        );
      }
    } catch (err) {
      console.error("[intake-cron] Failed to mark abandoned drafts:", err);
    }
  });

  console.log(
    "[tender-cron] Scheduler started. Daily crawl at 06:00; weekly shortlist Monday at 07:00.",
  );
}
