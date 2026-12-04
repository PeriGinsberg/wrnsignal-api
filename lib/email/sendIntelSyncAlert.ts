/**
 * Nightly intel sync alert (app/api/internal/intel/sync).
 *
 * Same Postmark client, stream, sender and inbox as sendIngestAlert, and the
 * same rule: it sends only when something is wrong (a failed run, an earlier
 * run found crashed, or no Healthchecks URL on production, so nobody would
 * notice the cron stopping). Postmark is imported lazily so the module loads
 * without mail credentials. Subject and body are pure.
 */

const ALERT_FROM_EMAIL = process.env.POSTMARK_FEEDBACK_FROM_EMAIL ?? "support@stopapplyingblind.com"
const ALERT_TO_EMAIL = process.env.INGEST_ALERT_TO_EMAIL ?? ALERT_FROM_EMAIL

export type IntelSyncAlert = {
  environment: string
  runId: string | null
  error: string | null   // this run failed
  crashed: string[]      // earlier runs that never finished
  noHealthcheck?: boolean // production has no INTEL_SYNC_HEALTHCHECK_URL
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

export function intelAlertSubject(a: IntelSyncAlert): string {
  const env = a.environment === "production" ? "" : " " + a.environment
  if (a.error) return `[SIGNAL${env}] intel sync failed`
  if (a.crashed.length) return `[SIGNAL${env}] intel sync: an earlier run never finished`
  return `[SIGNAL${env}] intel sync: Healthchecks is not being pinged`
}

export function intelAlertBody(a: IntelSyncAlert): string {
  const out: string[] = []
  if (a.error) out.push("The nightly intel sync failed. Changes made before the failure stand; the sync is safe", "to re-run, and the next run finishes the rest.", "", `Error: ${a.error}`, "")
  if (a.noHealthcheck) out.push("INTEL_SYNC_HEALTHCHECK_URL is not set on this deployment, so Healthchecks gets no ping and would", "not notice the nightly sync stopping. Set it on the wrnsignal-api project, Production only (never", "staging), then redeploy: environment variables reach new deployments only.", "")
  if (a.crashed.length) out.push("These earlier runs started and never finished (crashed or timed out). They are now marked failed:", ...a.crashed.map((c) => `  ${c}`), "")
  out.push(`Run: ${a.runId ?? "(not started)"}`, "History: SELECT * FROM intel_sync_runs ORDER BY started_at DESC LIMIT 10;",
    "Re-run by hand: tests/intel/sync.ts --target <env> --apply, or call the route with the cron secret.")
  return out.join("\n")
}

export async function sendIntelSyncAlert(a: IntelSyncAlert): Promise<void> {
  const { postmarkClient, MESSAGE_STREAM } = await import("../postmark")
  const text = intelAlertBody(a)
  await postmarkClient.sendEmail({
    From: ALERT_FROM_EMAIL,
    To: ALERT_TO_EMAIL,
    Subject: intelAlertSubject(a),
    TextBody: text,
    HtmlBody: `<pre style="font:13px/1.5 ui-monospace,Menlo,Consolas,monospace;color:#13294A;">${esc(text)}</pre>`,
    MessageStream: MESSAGE_STREAM,
  })
}
