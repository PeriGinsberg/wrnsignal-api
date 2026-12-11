// tests/email/sync-campaign-delivered-template.ts
//
// Creates (or updates) the Postmark template networking-campaign-delivered,
// sent by Deliver campaign and Re-send email (lib/email/sendNetworkingCampaignDelivered.ts).
// Same layout (signal-client) and palette as networking-plan-ready; the layout
// itself is not touched.
//
// One Postmark server serves dev, preview and production, but only the new
// flow sends this alias, so pushing it changes no email production sends today.
//
//   POSTMARK_API_KEY=... npx tsx tests/email/sync-campaign-delivered-template.ts
//
// Credentials come from process.env; this file never reads a .env file.

const TOKEN = process.env.POSTMARK_API_KEY
if (!TOKEN) throw new Error("Set POSTMARK_API_KEY")

const ALIAS = "networking-campaign-delivered"
const LAYOUT_ALIAS = "signal-client"
const SUBJECT = "{{subject_prefix}}Your networking campaign is ready"
const REVIEW_SESSION_URL = "https://calendly.com/peri-workforcereadynow/review-networking-plan"

const INK = "#08203F"
const LABEL = "#009BFF"
const RULE = "#FF6B00"
const CALLOUT = "#FFEEDC"
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"

async function pm(method: string, path: string, body?: any) {
  const res = await fetch("https://api.postmarkapp.com" + path, {
    method,
    headers: { "X-Postmark-Server-Token": TOKEN!, Accept: "application/json", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}

const num = (n: string) => `<span style="color:${RULE};font-weight:700;font-size:20px;line-height:1;">${n}</span>`
const bullet = (text: string, last = false) =>
  `<tr><td width="16" valign="top" style="width:16px;color:${RULE};font-weight:700;padding:0 0 ${last ? 0 : 8}px 0;">&bull;</td>
       <td valign="top" style="padding:0 0 ${last ? 0 : 8}px 0;">${text}</td></tr>`
const item = (n: string, text: string, last = false) =>
  `<tr><td width="26" valign="top" style="width:26px;padding:0 0 ${last ? 4 : 14}px 0;">${num(n)}</td>
       <td valign="top" style="padding:0 0 ${last ? 4 : 14}px 0;">${text}</td></tr>`

const html = `
<p style="margin:0 0 16px 0;">Hi {{first_name}},</p>

<p style="margin:0 0 24px 0;">Your networking campaign is ready, and everything you need to start is in SIGNAL.</p>

<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 28px 0;">
  <tr>
    <td align="center" bgcolor="${INK}" style="border-radius:6px;">
      <a href="{{login_url}}"
         style="display:inline-block;padding:14px 30px;font-family:${FONT};font-size:16px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:6px;">
        Log in to SIGNAL
      </a>
    </td>
  </tr>
</table>

<p style="margin:0 0 14px 0;font-size:11px;font-weight:700;letter-spacing:0.09em;text-transform:uppercase;color:${LABEL};">
  Here's what we've delivered
</p>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 10px 0;">
  ${item("1", "<strong>Your target contacts.</strong> Every contact we researched for you is loaded on your Networking page, grouped by segment.")}
  ${item("2", "<strong>Your messages.</strong> We have written your first message and two follow-ups for every contact. Each one is ready on that contact's page.")}
  ${item("3", `<strong>Your guide, Cold Networking with SIGNAL.</strong> <a href="{{guide_url}}" style="color:${INK};font-weight:700;">Open it here</a>. You'll also find it in your Coaching Hub under Shared documents. It explains our approach and walks you through every step in SIGNAL, with screenshots.`, true)}
</table>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 24px 0;">
  <tr>
    <td bgcolor="${CALLOUT}" style="padding:18px 20px;border-radius:8px;">
      <p style="margin:0 0 10px 0;font-size:11px;font-weight:700;letter-spacing:0.09em;text-transform:uppercase;color:${LABEL};">
        How to start this week
      </p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        ${bullet("Read the guide first.")}
        ${bullet("Open Networking and pick your first segment.")}
        ${bullet("Send 5 to 10 messages a day from your own email, and click <strong>I sent this</strong> after each one.", true)}
      </table>
    </td>
  </tr>
</table>

<p style="margin:0 0 16px 0;">SIGNAL flags every follow-up when it's due, so you never have to track dates yourself.</p>

<p style="margin:0 0 16px 0;">To walk through your campaign together, book a 30-minute session here: <a href="${REVIEW_SESSION_URL}" style="color:${INK};font-weight:700;">${REVIEW_SESSION_URL}</a></p>

<p style="margin:0 0 20px 0;">I'm looking forward to seeing who you connect with.</p>

<p style="margin:0 0 4px 0;">Best,</p>
`.trim()

const text = `Hi {{first_name}},

Your networking campaign is ready, and everything you need to start is in SIGNAL.

Log in to SIGNAL: {{login_url}}

Here's what we've delivered:

1. Your target contacts. Every contact we researched for you is loaded on your Networking page, grouped by segment.

2. Your messages. We have written your first message and two follow-ups for every contact. Each one is ready on that contact's page.

3. Your guide, Cold Networking with SIGNAL. Open it here: {{guide_url}}. You'll also find it in your Coaching Hub under Shared documents. It explains our approach and walks you through every step in SIGNAL, with screenshots.

How to start this week:

- Read the guide first.
- Open Networking and pick your first segment.
- Send 5 to 10 messages a day from your own email, and click I sent this after each one.

SIGNAL flags every follow-up when it's due, so you never have to track dates yourself.

To walk through your campaign together, book a 30-minute session here: ${REVIEW_SESSION_URL}

I'm looking forward to seeing who you connect with.

Best,`

async function main() {
  const body = { Name: "Networking campaign delivered", Alias: ALIAS, Subject: SUBJECT, HtmlBody: html, TextBody: text,
    LayoutTemplate: LAYOUT_ALIAS, TemplateType: "Standard" }
  const existing = await pm("GET", `/templates/${ALIAS}`)
  const r = existing.status === 200
    ? await pm("PUT", `/templates/${ALIAS}`, body)
    : await pm("POST", "/templates", body)
  console.log(`template ${ALIAS}: ${existing.status === 200 ? "updated" : "created"} -> ${r.status}`)
  if (r.status !== 200) { console.error(JSON.stringify(r.body)); process.exit(1) }

  const v = await pm("POST", "/templates/validate", {
    Subject: SUBJECT, HtmlBody: html, TextBody: text, LayoutTemplate: LAYOUT_ALIAS, TemplateType: "Standard",
    TestRenderModel: { first_name: "Lily", login_url: "https://example.com/login", guide_url: "https://example.com/guide", subject_prefix: "" },
  })
  for (const part of ["Subject", "HtmlBody", "TextBody"] as const) {
    const p = (v.body as any)?.[part]
    console.log(`  ${part}: valid=${p?.ContentIsValid} errors=${JSON.stringify(p?.ValidationErrors ?? [])}`)
  }
  const rendered: string = (v.body as any)?.HtmlBody?.RenderedContent ?? ""
  console.log(`  unresolved placeholders: ${[...rendered.matchAll(/\{\{[^}]+\}\}/g)].map((m) => m[0]).join(", ") || "none"}`)
  console.log(`  em dashes in render: ${(rendered.match(/—/g) || []).length}`)
}

main().catch((e) => { console.error(e); process.exit(1) })
