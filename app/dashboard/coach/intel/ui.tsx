"use client"

// Small shared pieces for the Company Intel pages.

import { useState, type CSSProperties, type ReactNode } from "react"
import { card, eyebrow } from "../../../../lib/dashboard-theme"
import { TYPE } from "../../../../lib/theme/surfaces"
import { Section } from "../Section"
import { CollapseToggle } from "../CollapseToggle"

// The WRN palette, as the Intel pages use it (Coaches Center, light surface).
// Navy carries every word. Blue is for links, labels and the active tab. Pale
// blue fills callouts and the hovered row. Teal is Open and success. Orange
// draws section rules and labels only, never body text. Peach fills highlight
// chips such as "Title only" and "2 postings".
export const WRN = {
  navy: "#08203F",
  blue: "#009BFF",
  pale: "#B6F2F8",
  paleBorder: "#7FDCE6",
  teal: "#00B3B3",
  tealFill: "#DDF5F5",
  orange: "#FF6B00",
  peach: "#FFEEDC",
  peachBorder: "#FFC08A",
  muted: "#46607A",
  line: "#DCE6EF",
} as const

export const chip: CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 6, padding: "2px 10px", borderRadius: 999, fontSize: TYPE.label, fontWeight: 700,
  background: "#FFFFFF", border: `1px solid ${WRN.line}`, color: WRN.navy, whiteSpace: "nowrap",
}
/** Highlight chip: "Title only", "2 postings", "Re-verify". */
export const chipPeach: CSSProperties = { ...chip, background: WRN.peach, border: `1px solid ${WRN.peachBorder}` }
/** Open and success. The teal draws the dot and the edge; the word stays navy. */
export const chipOk: CSSProperties = { ...chip, background: WRN.tealFill, border: `1px solid ${WRN.teal}` }
export const chipWarn = chipPeach
export const chipMuted: CSSProperties = { ...chip, background: "rgba(19,41,74,0.04)", color: WRN.muted }
export const Dot = ({ color }: { color: string }) => <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: 999, background: color, flex: "none" }} />

export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })

export const linkStyle: CSSProperties = { color: WRN.blue, fontWeight: 700, textDecoration: "none", overflowWrap: "anywhere" }
/** A field's caption above its control, in the label blue. */
export const blueLabel: CSSProperties = { color: WRN.blue, fontSize: TYPE.label, fontWeight: 800, letterSpacing: 0.6, textTransform: "uppercase", whiteSpace: "nowrap" }
/** A section's label: small orange caps over a short orange rule. */
export const sectionLabel: CSSProperties = { ...eyebrow, fontSize: 11, color: WRN.orange }
/** A pale-blue note: read-only banner, undo note, filter hint. */
export const callout: CSSProperties = { ...card, background: WRN.pale, border: `1px solid ${WRN.paleBorder}`, color: WRN.navy }
/** The page frame every Intel page shares. */
export const frame: CSSProperties = {
  padding: "24px max(16px, env(safe-area-inset-right, 0px)) 48px max(16px, env(safe-area-inset-left, 0px))",
  maxWidth: 1280, margin: "0 auto", color: WRN.navy, display: "flex", flexDirection: "column", gap: 16,
}
/** Row hover in pale blue, for a list of rows with this class. */
export const rowCss = (cls: string) => `.${cls} { border-top: 1px solid ${WRN.line}; transition: background 120ms; }
  .${cls}:first-child { border-top: none; border-radius: 18px 18px 0 0; }
  .${cls}:last-child { border-radius: 0 0 18px 18px; }
  .${cls}:only-child { border-radius: 18px; }
  .${cls}:hover, .${cls}:focus-visible { background: ${WRN.pale}; outline: none; }`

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
      accent={WRN.orange}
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

/** The Intel header: an orange section label, the title, and its two tabs, Companies and Jobs. */
export function IntelHeader({ active, blurb }: { active: "companies" | "jobs"; blurb: string }) {
  const tab = (key: "companies" | "jobs", href: string, label: string) => {
    const on = key === active
    return (
      <a href={href} aria-current={on ? "page" : undefined} style={{
        padding: "10px 4px", marginBottom: -1, fontWeight: 800, fontSize: TYPE.body, textDecoration: "none",
        color: on ? WRN.blue : WRN.muted, borderBottom: `3px solid ${on ? WRN.blue : "transparent"}`,
      }}>{label}</a>
    )
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <span style={sectionLabel}>Coaches Center</span>
      <h1 style={{ fontSize: TYPE.title, fontWeight: 950, letterSpacing: -0.5, margin: 0, color: WRN.navy }}>Intel</h1>
      <nav aria-label="Intel" style={{ display: "flex", gap: 24, borderBottom: `1px solid ${WRN.line}` }}>
        {tab("companies", "/dashboard/coach/intel", "Companies")}
        {tab("jobs", "/dashboard/coach/intel/jobs", "Jobs")}
      </nav>
      <p style={{ margin: "4px 0 0", color: WRN.navy }}>{blurb}</p>
    </div>
  )
}
