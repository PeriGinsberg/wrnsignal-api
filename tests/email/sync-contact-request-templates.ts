// tests/email/sync-contact-request-templates.ts
//
// Creates (or updates) the two Postmark templates behind "Request a contact
// from my coach" (lib/email/sendContactRequestEmails.ts):
//
//   contact-request   to the lead coach. Coach-facing: its own shell, no
//                     layout, no signature (same as the task emails).
//   contact-added     to the client. Client-facing: the signal-client layout,
//                     so it carries the signature.
//
// contact-added links straight to the contact; a signed-out client is brought
// back to it after sign-in (lib/auth/returnAfterSignIn.ts).
//
// ONE POSTMARK SERVER FOR STAGING AND PRODUCTION: a push changes the live
// production template. Any new wording therefore sits behind a flag that
// production code does not send yet.
//
//   POSTMARK_API_KEY=... npx tsx tests/email/sync-contact-request-templates.ts
//
// Credentials come from process.env; this file never reads a .env file.

const TOKEN = process.env.POSTMARK_API_KEY
if (!TOKEN) throw new Error("Set POSTMARK_API_KEY")

const LAYOUT_ALIAS = "signal-client"

const INK = "#08203F"
const LABEL = "#009BFF"
const RULE = "#FF6B00"
const MUTED = "#4A6478"
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"

async function pm(method: string, path: string, body?: unknown) {
  const res = await fetch("https://api.postmarkapp.com" + path, {
    method,
    headers: { "X-Postmark-Server-Token": TOKEN!, Accept: "application/json", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, body: (await res.json().catch(() => null)) as any }
}

function shell(inner: string): string {
  return `<!doctype html>
<html><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
<body style="margin:0;padding:0;background-color:#F2FAFD;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F2FAFD;">
    <tr><td align="center" style="padding:28px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background-color:#FFFFFF;border-radius:10px;">
        <tr><td style="padding:24px 28px 0 28px;">
          <table role="presentation" width="100%"><tr><td style="height:3px;line-height:3px;font-size:0;background-color:${RULE};">&nbsp;</td></tr></table>
        </td></tr>
        <tr><td style="padding:20px 28px 26px 28px;font-family:${FONT};color:${INK};font-size:15px;line-height:1.6;">
${inner}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`
}

const button = (hrefVar: string, label: string) => `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 22px 0;">
  <tr><td align="center" bgcolor="${INK}" style="border-radius:6px;">
    <a href="${hrefVar}" style="display:inline-block;padding:12px 26px;font-family:${FONT};font-size:15px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:6px;">${label}</a>
  </td></tr>
</table>`

// ---------------------------------------------------------------------------
// contact-request (to the lead coach)
// ---------------------------------------------------------------------------
const REQUEST = {
  alias: "contact-request",
  name: "Contact request (to coach)",
  // not_applied is true for a "Networking only, not applying" job. Code that
  // does not send it gets the original text, word for word.
  subject: "{{subject_prefix}}{{client_name}} asked for a contact at {{company}}{{#not_applied}} (not applied){{/not_applied}}",
  html: shell(`
          <p style="margin:0 0 6px 0;font-size:11px;font-weight:700;letter-spacing:0.09em;text-transform:uppercase;color:${LABEL};">Contact request</p>
          <p style="margin:0 0 14px 0;font-size:19px;font-weight:700;">{{client_name}} asked for a contact at {{company}}</p>{{#not_applied}}
          <p style="margin:0 0 14px 0;">{{../client_name}} saw {{../job_title}} at {{../company}} and wants a contact to network with. <strong>They have NOT applied.</strong></p>{{/not_applied}}

          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:14px;">
            <tr><td width="92" style="padding:3px 0;color:${MUTED};">Client</td><td style="padding:3px 0;">{{client_name}}</td></tr>
            <tr><td width="92" style="padding:3px 0;color:${MUTED};">Job</td><td style="padding:3px 0;">{{job_title}}</td></tr>
            <tr><td width="92" style="padding:3px 0;color:${MUTED};">Company</td><td style="padding:3px 0;">{{company}}</td></tr>
          </table>

          <p style="margin:16px 0 0 0;">Add a contact at {{company}} and a suggested message on {{client_first_name}}'s Networking board, then click <strong>Notify client</strong> on the contact's page. SIGNAL emails {{client_first_name}} a link to the contact.</p>
${button("{{board_url}}", "Open {{client_first_name}}'s Networking board")}
          <p style="margin:0;font-size:13px;color:${MUTED};">Reply to this email to write to {{client_first_name}} directly.</p>`),
  text: `Contact request

{{client_name}} asked for a contact at {{company}}.{{#not_applied}}

{{../client_name}} saw {{../job_title}} at {{../company}} and wants a contact to network with. They have NOT applied.{{/not_applied}}

Client: {{client_name}}
Job: {{job_title}}
Company: {{company}}

Add a contact at {{company}} and a suggested message on {{client_first_name}}'s Networking board, then click Notify client on the contact's page. SIGNAL emails {{client_first_name}} a link to the contact.

Open {{client_first_name}}'s Networking board: {{board_url}}

Reply to this email to write to {{client_first_name}} directly.`,
  layout: null as string | null,
  variants: [{ not_applied: true }, { not_applied: false }] as Record<string, unknown>[],
  model: {
    subject_prefix: "", coach_first_name: "Erin", client_name: "Lily Chen", client_first_name: "Lily",
    job_title: "Operations Analyst", company: "Globex", board_url: "https://example.com/board",
  },
}

// ---------------------------------------------------------------------------
// contact-added (to the client)
// ---------------------------------------------------------------------------
const ADDED = {
  alias: "contact-added",
  name: "Contact added by your coach",
  // ONE TEMPLATE, TWO TEXTS. has_message is true when the coach saved a
  // suggested message on the contact; without one the email asks the client
  // to write their own.
  subject: "{{subject_prefix}}Your coach added a contact {{#has_message}}and suggested message {{/has_message}}for {{company}}",
  html: `
<p style="margin:0 0 16px 0;">Hi {{first_name}},</p>

<p style="margin:0 0 16px 0;">You asked for a contact at {{company}} for {{^not_applied}}your{{/not_applied}}{{#not_applied}}the{{/not_applied}} {{job_title}} {{^not_applied}}application{{/not_applied}}{{#not_applied}}job{{/not_applied}}. {{coach_name}} added <strong>{{contact_name}}</strong> to your Networking board{{#has_message}}, with a suggested message ready to send{{/has_message}}.</p>
${button("{{contact_url}}", "Open {{contact_name}}")}
<p style="margin:0 0 16px 0;">{{#has_message}}Make the message your own{{/has_message}}{{^has_message}}Write a short message{{/has_message}}, send it from your own email or LinkedIn, then click <strong>I sent this</strong> so SIGNAL can flag your follow-ups.</p>

<p style="margin:0 0 4px 0;">Best,</p>
`.trim(),
  text: `Hi {{first_name}},

You asked for a contact at {{company}} for {{^not_applied}}your{{/not_applied}}{{#not_applied}}the{{/not_applied}} {{job_title}} {{^not_applied}}application{{/not_applied}}{{#not_applied}}job{{/not_applied}}. {{coach_name}} added {{contact_name}} to your Networking board{{#has_message}}, with a suggested message ready to send{{/has_message}}.

Open {{contact_name}}: {{contact_url}}

{{#has_message}}Make the message your own{{/has_message}}{{^has_message}}Write a short message{{/has_message}}, send it from your own email or LinkedIn, then click I sent this so SIGNAL can flag your follow-ups.

Best,`,
  layout: LAYOUT_ALIAS as string | null,
  model: {
    subject_prefix: "", first_name: "Lily", coach_name: "Erin", job_title: "Operations Analyst",
    company: "Globex", contact_name: "Pat Lee", contact_url: "https://example.com/contact", has_message: true,
  },
  variants: [{ has_message: false }, { not_applied: true }] as Record<string, unknown>[],
}

async function push(t: typeof REQUEST) {
  const body = {
    Name: t.name, Alias: t.alias, Subject: t.subject, HtmlBody: t.html, TextBody: t.text, TemplateType: "Standard",
    ...(t.layout ? { LayoutTemplate: t.layout } : {}),
  }
  const existing = await pm("GET", `/templates/${t.alias}`)
  const r = existing.status === 200 ? await pm("PUT", `/templates/${t.alias}`, body) : await pm("POST", "/templates", body)
  console.log(`template ${t.alias}: ${existing.status === 200 ? "updated" : "created"} -> ${r.status}`)
  if (r.status !== 200) { console.error(JSON.stringify(r.body)); process.exit(1) }

  const v = await pm("POST", "/templates/validate", {
    Subject: t.subject, HtmlBody: t.html, TextBody: t.text, TemplateType: "Standard",
    ...(t.layout ? { LayoutTemplate: t.layout } : {}),
    TestRenderModel: t.model,
  })
  for (const part of ["Subject", "HtmlBody", "TextBody"] as const) {
    const p = v.body?.[part]
    console.log(`  ${part}: valid=${p?.ContentIsValid} errors=${JSON.stringify(p?.ValidationErrors ?? [])}`)
  }
  report(v.body)
  for (const extra of t.variants) {
    const vv = await pm("POST", "/templates/validate", {
      Subject: t.subject, HtmlBody: t.html, TextBody: t.text, TemplateType: "Standard",
      ...(t.layout ? { LayoutTemplate: t.layout } : {}),
      TestRenderModel: { ...t.model, ...extra },
    })
    console.log(`  variant ${JSON.stringify(extra)}:`)
    report(vv.body)
    console.log(`  text: ${JSON.stringify(vv.body?.TextBody?.RenderedContent)}`)
  }
}

function report(body: any) {
  const rendered: string = body?.HtmlBody?.RenderedContent ?? ""
  console.log(`  subject renders: ${JSON.stringify(body?.Subject?.RenderedContent)}`)
  console.log(`  unresolved placeholders: ${[...rendered.matchAll(/\{\{[^}]+\}\}/g)].map((m) => m[0]).join(", ") || "none"}`)
  console.log(`  em dashes in render: ${(rendered.match(/—/g) || []).length}`)
}

async function main() {
  await push(REQUEST)
  await push(ADDED)
}

main().catch((e) => { console.error(e); process.exit(1) })
