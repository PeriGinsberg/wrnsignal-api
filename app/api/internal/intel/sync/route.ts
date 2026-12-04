// app/api/internal/intel/sync/route.ts
//
// The nightly intel sync, 08:00 UTC (3am Eastern), after the job-sourcing runs.
// The work is lib/intel/sync.ts; the run log, overlap guard and "never shrinks"
// check are lib/intel/run.ts. This route adds the two alarms:
//
//   - EMAIL when a run fails, or finds an earlier run that never finished
//     (sendIntelSyncAlert). Opt-in per environment with MONITOR_ALERTS_ENABLED,
//     like the artifact-write monitor, so staging (which deploys as
//     "production" and runs this cron against dev) does not mail.
//     Also when production has no INTEL_SYNC_HEALTHCHECK_URL (2026-12-04: the
//     variable was missing and the first cron pinged nothing, silently).
//     Production only: previews share MONITOR_ALERTS_ENABLED and have no URL.
//   - HEALTHCHECKS.IO, pinged on success and on /fail. INTEL_SYNC_HEALTHCHECK_URL
//     is set on the PRODUCTION project only, never staging: staging pinging the
//     production check would keep it green while production was dead. If the
//     route never runs at all, Healthchecks notices the missing ping; the
//     artifact-write monitor also watches intel_sync_runs as a backstop.
//
// Vercel Cron sends `Authorization: Bearer $CRON_SECRET`; manual runs use the
// same header.

import { type NextRequest } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { runIntelSync } from "@/lib/intel/run"
import { sendIntelSyncAlert } from "@/lib/email/sendIntelSyncAlert"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 300

function authorised(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  return (req.headers.get("authorization") || "") === `Bearer ${secret}`
}

async function ping(suffix: "" | "/fail"): Promise<true | false | "not_configured"> {
  const url = process.env.INTEL_SYNC_HEALTHCHECK_URL
  if (!url) return "not_configured"
  try { return (await fetch(url + suffix, { method: "POST" })).ok } catch { return false }
}

export async function GET(req: NextRequest) {
  if (!authorised(req)) return Response.json({ ok: false, error: "unauthorised" }, { status: 401 })
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return Response.json({ ok: false, error: "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY" }, { status: 500 })
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const environment = process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "unknown"
  const trigger = req.headers.get("user-agent")?.includes("vercel-cron") ? "cron" : "manual"

  const out = await runIntelSync(db, trigger)
  if (out.status === "skipped") return Response.json({ ok: true, ...out })

  const failed = out.status === "failed"
  const noHealthcheck = !process.env.INTEL_SYNC_HEALTHCHECK_URL && process.env.VERCEL_ENV === "production"
  let alerted = false
  if ((failed || out.crashed.length || noHealthcheck) && process.env.MONITOR_ALERTS_ENABLED === "true") {
    try {
      await sendIntelSyncAlert({ environment, runId: out.runId, error: failed ? out.error : null, crashed: out.crashed, noHealthcheck })
      alerted = true
    } catch (e: any) {
      console.error("[intel/sync] alert email failed:", e?.message ?? e)
    }
  }
  const pinged = await ping(failed ? "/fail" : "")
  if (failed) console.error("[intel/sync] failed:", out.error)
  return Response.json({ ok: !failed, ...out, alerted, pinged }, { status: failed ? 500 : 200 })
}
