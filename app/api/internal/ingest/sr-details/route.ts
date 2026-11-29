// app/api/internal/ingest/sr-details/route.ts
//
// SmartRecruiters descriptions (lib/ingest/srDetails.ts): fetches the detail of
// each live, rule-passing, undecided SmartRecruiters posting that has no
// description yet, so the pipeline's enrich step picks it up. Cron 04:50 UTC,
// after the SmartRecruiters sweep (04:00-04:45) and before the 05:00 ticks.
// Also callable by hand (same auth); ?limit=N overrides the default 1500.
//
// Requires 20261206_smartrecruiters_details.sql (postings.detail_fetched_at).

import { type NextRequest } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { fillSmartRecruitersDetails } from "@/lib/ingest/srDetails"
import { TICK_BUDGET_MS } from "@/lib/pipeline/tick"
import { sendPipelineEmail } from "@/lib/email/sendPipelineAlert"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
// No new fetch starts after TICK_BUDGET_MS (640s); the rest is for writes in flight.
export const maxDuration = 800

function authorised(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  return (req.headers.get("authorization") || "") === `Bearer ${secret}`
}

export async function GET(req: NextRequest) {
  if (!authorised(req)) return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  const environment = process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "unknown"
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return Response.json({ ok: false, error: "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set" }, { status: 500 })
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const n = Number(req.nextUrl.searchParams.get("limit"))
  const limit = Number.isInteger(n) && n > 0 ? n : undefined

  try {
    const s = await fillSmartRecruitersDetails(sb, { limit, deadline: Date.now() + TICK_BUDGET_MS })
    const summary = { ...s, errors: s.errors.length }
    // One line per run, so `vercel logs` shows every run, not only failures.
    console.log(`[sr-details] ${JSON.stringify(summary)}`)
    if (s.errors.length) {
      const batches = s.errors.filter((e) => e.id.startsWith("batch:")).length
      await sendPipelineEmail(`Job sourcing: SmartRecruiters details had ${s.errors.length} error(s)`,
        `${s.errors.length} error(s) in this run: ${batches} batch(es) skipped after a selection query failed, ` +
        `${s.errors.length - batches} posting fetch(es) failed. Nothing failed is stamped, so the next run retries it.` +
        `${s.more ? " Postings are still left: run it again." : ""}\n\n` +
        s.errors.slice(0, 10).map((e) => `${e.id}: ${e.error}`).join("\n") +
        `\n\nSummary: ${JSON.stringify(summary)}\nEnvironment: ${environment}`).catch(() => {})
    }
    return Response.json({ ok: true, environment, ...summary, firstErrors: s.errors.slice(0, 5) })
  } catch (err: any) {
    const message = String(err?.message || err).slice(0, 500)
    console.error(`[sr-details] run failed: ${message}`)
    await sendPipelineEmail("Job sourcing: SmartRecruiters details run failed", `${message}\nEnvironment: ${environment}`).catch(() => {})
    return Response.json({ ok: false, environment, error: message }, { status: 500 })
  }
}
