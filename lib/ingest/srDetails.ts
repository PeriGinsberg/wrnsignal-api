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
 *
 * IN BATCHES (2026-11-29, first prod run). Selecting all 8,177 candidates and
 * their matches before fetching anything ran ~50 statements up front; on a slow
 * moment one passed prod's 8s API statement limit and the run ended having
 * written nothing (the same postings scan took 117 ms, then 3.7 s). Now each
 * batch reads the next postings by id (keyset, not offset), looks up their
 * matches, fetches and writes, then moves on. A statement timeout is retried;
 * a batch that still fails is reported and skipped (nothing stamped, so the
 * next run takes it), and only a failed postings read stops the run, since
 * the next batch cannot be found without it.
 */

import type { SupabaseClient } from "@supabase/supabase-js"
import { detailText, fetchDetail } from "./smartrecruiters"
import { HttpFailed } from "./http"
import { LIVE_DAYS } from "../match/runMatching"

export type SrDetailSummary = {
  /** Qualifying postings found in the batches read (not the total left: see more). */
  eligible: number
  /** Taken this run (up to the limit). */
  picked: number
  /** Description stored. */
  withText: number
  /** Ad had no text: stamped, nothing stored. */
  empty: number
  /** 404/410: the posting is gone. Stamped. */
  gone: number
  /** Found but not started: the deadline passed. Taken next run. */
  deferred: number
  /** Batches read. */
  batches: number
  /** Stopped before reading every candidate (deadline, limit or a failed postings read): run again. */
  more: boolean
  /** Per posting, or per batch ("batch:<first id>") when a selection query failed. */
  errors: { id: string; error: string }[]
}

const TIMEOUT = /statement timeout|canceling statement/i
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** One select, retried on a statement timeout. Its error names the query. */
async function select<T>(label: string, run: () => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>, retries: number, pauseMs: number): Promise<T[]> {
  for (let attempt = 0; ; attempt++) {
    const { data, error } = await run()
    if (!error) return data ?? []
    const message = String(error.message ?? "")
    if (attempt < retries && TIMEOUT.test(message)) { await sleep(pauseMs * (attempt + 1)); continue }
    throw new Error(`srDetails: ${label}: ${message}`)
  }
}

export async function fillSmartRecruitersDetails(
  sb: SupabaseClient,
  opts: { limit?: number; concurrency?: number; deadline?: number; batchSize?: number; retries?: number; retryPauseMs?: number } = {},
): Promise<SrDetailSummary> {
  const limit = opts.limit ?? 1500
  const batchSize = opts.batchSize ?? 100
  const retries = opts.retries ?? 2
  const pauseMs = opts.retryPauseMs ?? 1000
  const since = new Date(Date.now() - LIVE_DAYS * 86400e3).toISOString()
  const past = () => opts.deadline !== undefined && Date.now() >= opts.deadline
  const s: SrDetailSummary = { eligible: 0, picked: 0, withText: 0, empty: 0, gone: 0, deferred: 0, batches: 0, more: false, errors: [] }

  const write = async (id: string, patch: Record<string, unknown>) => {
    const { error } = await sb.from("postings").update({ ...patch, detail_fetched_at: new Date().toISOString() }).eq("id", id)
    if (error) throw new Error("srDetails: postings update: " + error.message)
  }
  const one = async (p: { id: string; org_slug: string; source_job_id: string }, raw: any) => {
    try {
      let json: any
      try {
        json = (await fetchDetail(p.org_slug, p.source_job_id)).json
      } catch (e) {
        if (e instanceof HttpFailed && (e.status === 404 || e.status === 410)) { await write(p.id, {}); s.gone++; return }
        throw e
      }
      const text = detailText(json)
      if (text) { await write(p.id, { raw: { ...raw, description: text } }); s.withText++ }
      else { await write(p.id, {}); s.empty++ }
    } catch (e: any) {
      s.errors.push({ id: p.id, error: String(e?.message ?? e).slice(0, 300) })
    }
  }

  let after: string | null = null
  for (;;) {
    if (s.picked >= limit || past()) { s.more = true; break }

    // 1. The next candidates, by id after the last batch's.
    let postings: { id: string; org_slug: string; source_job_id: string }[]
    try {
      postings = await select("postings select", () => {
        let q = sb.from("postings").select("id, org_slug, source_job_id").eq("source", "smartrecruiters").gte("last_seen_at", since).is("closed_at", null)
          .is("description_md5", null).is("detail_fetched_at", null).not("source_job_id", "is", null)
        if (after) q = q.gt("id", after)
        return q.order("id").limit(batchSize)
      }, retries, pauseMs)
    } catch (e: any) {
      // Without this read the next batch cannot be found: stop, and say so.
      s.errors.push({ id: `batch:${after ?? "start"}`, error: String(e?.message ?? e).slice(0, 300) })
      s.more = true
      break
    }
    if (!postings.length) break
    s.batches++
    after = postings[postings.length - 1].id
    const batchId = `batch:${postings[0].id}`

    try {
      // 2. Only postings some client could see: a match that passed the rules and is undecided.
      const ids = postings.map((p) => p.id)
      const matched = await select<{ posting_id: string }>("posting_matches lookup", () => sb.from("posting_matches").select("posting_id")
        .in("posting_id", ids).eq("rule_failures", "{}").is("action", null), retries, pauseMs)
      const wanted = new Set(matched.map((m) => m.posting_id))
      const batch = postings.filter((p) => wanted.has(p.id)).slice(0, limit - s.picked)
      if (!batch.length) continue

      // 3. raw for the postings taken: the description is merged into it.
      const raws = new Map((await select<{ id: string; raw: any }>("postings raw", () => sb.from("postings").select("id, raw")
        .in("id", batch.map((p) => p.id)), retries, pauseMs)).map((r) => [r.id, r.raw ?? {}]))
      // Counted once the batch can be worked, so a failed batch is its error alone.
      s.eligible += batch.length
      s.picked += batch.length

      // 4. Fetch and write, a few at a time; none starts after the deadline.
      let next = 0
      await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 4, batch.length) }, async () => {
        for (;;) {
          const i = next++
          if (i >= batch.length) return
          if (past()) { s.deferred++; continue }
          await one(batch[i], raws.get(batch[i].id))
        }
      }))
    } catch (e: any) {
      // A selection query failed past its retries: skip this batch (nothing stamped, so the next run takes it).
      s.errors.push({ id: batchId, error: String(e?.message ?? e).slice(0, 300) })
    }
  }
  return s
}
