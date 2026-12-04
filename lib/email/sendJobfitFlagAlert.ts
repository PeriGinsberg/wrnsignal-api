// JobFit Flags: tell Peri the moment a coach flags a Source-a-Job result.
// Same support sender as sendFeedbackNotification.ts. Postmark is imported
// lazily because lib/postmark.ts throws at load without a key.

const FROM = process.env.POSTMARK_FEEDBACK_FROM_EMAIL ?? "support@stopapplyingblind.com"
const TO = process.env.JOBFIT_FLAG_TO_EMAIL ?? "peri@workforcereadynow.com"

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

export async function sendJobfitFlagAlert(p: {
  flagId: string
  flagNumber: number
  flaggedBy: string
  clientName: string
  jobTitle: string
  companyName: string
  jobUrl: string | null
  decision: string | null
  score: number | null
  note: string | null
  pageUrl: string
}): Promise<void> {
  const { postmarkClient, MESSAGE_STREAM } = await import("../postmark")
  const result = [p.decision, p.score != null ? String(p.score) : null].filter(Boolean).join(", ") || "none"

  const text = `${p.flaggedBy} flagged a JobFit result: Flag #${p.flagNumber}.

Client: ${p.clientName}
Job: ${p.jobTitle} at ${p.companyName}
Result: ${result}
Posting: ${p.jobUrl || "none"}

Note:
${p.note || "(no note)"}

Open the flag: ${p.pageUrl}
Flag id: ${p.flagId}`

  const row = (k: string, v: string) =>
    `<tr><td style="padding:4px 0;color:#666;width:90px;vertical-align:top;">${k}</td><td style="padding:4px 0;">${v}</td></tr>`

  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f6f7f9;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#13294A;">
<div style="max-width:600px;margin:24px auto;padding:0 20px;">
  <div style="font-size:16px;font-weight:600;margin-bottom:14px;">${esc(p.flaggedBy)} flagged a JobFit result: Flag #${p.flagNumber}</div>
  <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:16px;">
    ${row("Client", esc(p.clientName))}
    ${row("Job", `${esc(p.jobTitle)} at ${esc(p.companyName)}`)}
    ${row("Result", esc(result))}
    ${row("Posting", p.jobUrl ? `<a href="${esc(p.jobUrl)}" style="color:#1a5fb4;">${esc(p.jobUrl)}</a>` : "none")}
  </table>
  <div style="background:#fff;border:1px solid #e3e6ea;border-radius:8px;padding:14px;font-size:14px;line-height:1.6;white-space:pre-wrap;margin-bottom:16px;">${esc(p.note || "(no note)")}</div>
  <a href="${esc(p.pageUrl)}" style="display:inline-block;background:#13294A;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px;font-size:14px;">Open JobFit Flags</a>
</div></body></html>`

  await postmarkClient.sendEmail({
    From: FROM,
    To: TO,
    Subject: `[JobFit Flag #${p.flagNumber}]${p.jobTitle} at ${p.companyName} for ${p.clientName}`,
    TextBody: text,
    HtmlBody: html,
    MessageStream: MESSAGE_STREAM,
    Tag: "jobfit-flag",
  })
}
