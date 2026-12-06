"use client"

// Small shared pieces for the Company Intel pages.

import { useState, type CSSProperties, type ReactNode } from "react"
import { T } from "../../../../lib/dashboard-theme"
import { TYPE } from "../../../../lib/theme/surfaces"
import { Section } from "../Section"
import { CollapseToggle } from "../CollapseToggle"

export const chip: CSSProperties = {
  display: "inline-flex", alignItems: "center", padding: "2px 8px", borderRadius: 999, fontSize: TYPE.label, fontWeight: 700,
  background: T.GLASS, border: `1px solid ${T.BORDER_SOFT}`, color: T.TEXT, whiteSpace: "nowrap",
}
export const chipOk: CSSProperties = { ...chip, background: T.SUCCESS_BG, border: `1px solid ${T.SUCCESS_BORDER}` }
export const chipWarn: CSSProperties = { ...chip, background: T.WARNING_BG, border: `1px solid ${T.ORANGE_BORDER_MED}` }

export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })

export const linkStyle: CSSProperties = { color: T.INK_LINK, fontWeight: 700, textDecoration: "none", overflowWrap: "anywhere" }

/** LinkedIn's "in" mark, for a contact's profile link. Decorative: the link carries the label. */
export function LinkedInIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect width="24" height="24" rx="4" fill="#0A66C2" />
      <path fill="#fff" d="M7.1 9.6h-2.6v8.3h2.6V9.6zM5.8 5.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM19.5 13.3c0-2.5-1.3-3.9-3.4-3.9-1.5 0-2.3.8-2.6 1.4V9.6H11v8.3h2.6v-4.4c0-1.2.5-2 1.6-2s1.6.8 1.6 2v4.4h2.6v-4.6z" />
    </svg>
  )
}

/** A Section that folds to its header (CollapseToggle). Open on every load, like Coach Home. */
export function CollapsibleSection({ title, count, extra, children }: { title: string; count?: string; extra?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <Section
      title={title}
      count={count}
      headerRight={
        <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
          {open && extra}
          <CollapseToggle open={open} onToggle={() => setOpen((v) => !v)} label={title} />
        </span>
      }
    >
      {open ? children : null}
    </Section>
  )
}

/** The Intel header: the title and its two tabs, Companies and Jobs. */
export function IntelHeader({ active, blurb }: { active: "companies" | "jobs"; blurb: string }) {
  const tab = (key: "companies" | "jobs", href: string, label: string) => {
    const on = key === active
    return (
      <a href={href} aria-current={on ? "page" : undefined} style={{
        padding: "8px 16px", borderRadius: 999, fontWeight: 800, fontSize: TYPE.secondary, textDecoration: "none",
        color: on ? T.TEXT : T.MUTED, background: on ? T.GLASS : "transparent", border: `1px solid ${on ? T.BORDER_SOFT : "transparent"}`,
      }}>{label}</a>
    )
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <h1 style={{ fontSize: TYPE.title, fontWeight: 900, margin: 0 }}>Intel</h1>
      <nav aria-label="Intel" style={{ display: "flex", gap: 6 }}>
        {tab("companies", "/dashboard/coach/intel", "Companies")}
        {tab("jobs", "/dashboard/coach/intel/jobs", "Jobs")}
      </nav>
      <p style={{ margin: 0, color: T.MUTED }}>{blurb}</p>
    </div>
  )
}
