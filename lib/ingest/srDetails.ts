/**
 * SmartRecruiters descriptions, fetched one posting at a time (Peri, 2026-11-29).
 *
 * The postings list (smartrecruiters.ts fetch) carries no job text, so a
 * SmartRecruiters posting's description_md5 stayed NULL and it was never
 * enriched, judged or released. This fetches the detail of each posting that
 * could reach a queue and stores the text in raw.description; description_md5
 * is generated from it, and enrich, match and release take it from there
 * unchanged.
 *
 * WHICH POSTINGS: SmartRecruiters, live as matching reads it (seen in the last
 * LIVE_DAYS, not closed), no description yet, never fetched, and with a match
 * row that passed every rule and is undecided. A posting that failed a client's
 * rules, or that a coach already decided, gains nothing from a description.
 *
 * WHAT IT WRITES: raw.description and detail_fetched_at. A 404/410 or an ad
 * with no text stamps detail_fetched_at alone, so it is not asked for again.
 * Any other failure stamps nothing: the next run retries it. The nightly sweep
 * re-finds postings with the list item as raw; postings_touch_last_seen()
 * keeps the stored description, and a detail write does not move last_seen_at
 * (20261206_smartrecruiters_details.sql).
 */

import type { SupabaseClient } from "@supabase/supabase-js"
import { detailText, fetchDetail } from "./smartrecruiters"
import { HttpFailed } from "./http"
import { LIVE_DAYS } from "../match/runMatching"

export type SrDetailSummary = {
  /** Postings that qualify, before the limit. */
  eligible: number
  /** Taken this run (eligible, up to the limit). */
  picked: number
  /** Description stored. */
  withText: number
  /** Ad had no text: stamped, nothing stored. */
  empty: number
  /** 404/410: the posting is gone. Stamped. */
  gone: number
  /** Not started: the deadline passed. Taken next run. */
  deferred: number
  errors: { id: string; error: string }[]
}

async function pageAll<T>(q: (a: number, b: number) => any): Promise<T[]> {
  const out: T[] = []
  for (let a = 0; ; a += 1000) {
    const { data, error } = await q(a, a + 999)
    if (error) throw new Error(error.message)
    out.push(...(data ?? []))
    if (!data || data.length < 1000) return out
  }
}

const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))

export async function fillSmartRecruitersDetails(
  sb: SupabaseClient,
  opts: { limit?: number; concurrency?: number; deadline?: number } = {},
): Promise<SrDetailSummary> {
  const limit = opts.limit ?? 1500
  const since = new Date(Date.now() - LIVE_DAYS * 86400e3).toISOString()

  const postings = await pageAll<{ id: string; org_slug: string; source_job_id: string | null }>((a, b) => sb.from("postings")
    .select("id, org_slug, source_job_id").eq("source", "smartrecruiters").gte("last_seen_at", since).is("closed_at", null)
    .is("description_md5", null).is("detail_fetched_at", null).not("source_job_id", "is", null).order("id").range(a, b))

  // Only postings some client could see: a match row that passed the rules and is undecided.
  const wanted = new Set<string>()
  for (const ids of chunks(postings.map((p) => p.id), 200)) {
    const rows = await pageAll<{ posting_id: string }>((a, b) => sb.from("posting_matches").select("posting_id")
      .in("posting_id", ids).eq("rule_failures", "{}").is("action", null).order("posting_id").range(a, b))
    for (const r of rows) wanted.add(r.posting_id)
  }
  const eligible = postings.filter((p) => wanted.has(p.id))
  const picked = eligible.slice(0, limit)

  // raw only for the postings taken: the description is merged into it.
  const raws = new Map<string, any>()
  for (const ids of chunks(picked.map((p) => p.id), 100)) {
    const { data, error } = await sb.from("postings").select("id, raw").in("id", ids)
    if (error) throw new Error("postings raw: " + error.message)
    for (const r of data ?? []) raws.set(r.id, r.raw ?? {})
  }

  const s: SrDetailSummary = { eligible: eligible.length, picked: picked.length, withText: 0, empty: 0, gone: 0, deferred: 0, errors: [] }
  const write = async (id: string, patch: Record<string, unknown>) => {
    const { error } = await sb.from("postings").update({ ...patch, detail_fetched_at: new Date().toISOString() }).eq("id", id)
    if (error) throw new Error("postings update: " + error.message)
  }

  let next = 0
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 4, picked.length) }, async () => {
    for (;;) {
      const i = next++
      if (i >= picked.length) return
      if (opts.deadline !== undefined && Date.now() >= opts.deadline) { s.deferred++; continue }
      const p = picked[i]
      try {
        let json: any
        try {
          json = (await fetchDetail(p.org_slug, p.source_job_id!)).json
        } catch (e) {
          if (e instanceof HttpFailed && (e.status === 404 || e.status === 410)) { await write(p.id, {}); s.gone++; continue }
          throw e
        }
        const text = detailText(json)
        if (text) { await write(p.id, { raw: { ...raws.get(p.id), description: text } }); s.withText++ }
        else { await write(p.id, {}); s.empty++ }
      } catch (e: any) {
        s.errors.push({ id: p.id, error: String(e?.message ?? e).slice(0, 300) })
      }
    }
  }))
  return s
}
