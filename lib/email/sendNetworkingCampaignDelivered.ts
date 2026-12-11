// lib/email/sendNetworkingCampaignDelivered.ts
//
// "Your networking campaign is ready", sent when a coach clicks Deliver
// campaign, and again on Re-send email.
//
// A NEW TEMPLATE, not networking-plan-ready. One Postmark server serves dev and
// production, and production still sends networking-plan-ready from the old
// flow, so editing that template would change production's email at once.
// networking-plan-ready can be retired once this flow is in production.

import { sendToClient } from "./send"
import { signalLoginUrl } from "../urls"

export const NETWORKING_CAMPAIGN_TEMPLATE = "networking-campaign-delivered"

export async function sendNetworkingCampaignDelivered(args: {
  to: string
  firstName: string
  guideUrl: string
  coachClientId: string
  actor: string | null
}): Promise<{ ok: true; to: string } | { ok: false; error: string }> {
  let loginUrl: string
  try {
    loginUrl = signalLoginUrl()
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e) }
  }
  const r = await sendToClient({
    to: args.to,
    templateAlias: NETWORKING_CAMPAIGN_TEMPLATE,
    log: { type: "networking_campaign", coachClientId: args.coachClientId, actor: args.actor },
    model: { first_name: args.firstName || "there", login_url: loginUrl, guide_url: args.guideUrl },
  })
  return r.ok ? { ok: true, to: r.to } : { ok: false, error: r.error }
}
