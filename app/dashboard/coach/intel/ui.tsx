"use client"

// Small shared pieces for the Company Intel pages.

import { useState, type CSSProperties, type ReactNode } from "react"
import { card, eyebrow } from "../../../../lib/dashboard-theme"
import { TYPE } from "../../../../lib/theme/surfaces"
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

// ── The coach dashboard's look (Coach Home: "Clients by phase", "My active tasks") ──

/** Coach Home's section card: a 2px top edge and an icon in the section's colour,
 *  the title, an optional count pill, a header slot, and a fold toggle. */
export function IntelCard({ icon, title, color, count, headerRight, children, allowOverflow, collapsible = true }: {
  icon: ReactNode; title: string; color: string; count?: number; headerRight?: ReactNode; children: ReactNode
  /** for cards whose rows open popovers past the card's edge */
  allowOverflow?: boolean; collapsible?: boolean
}) {
  const [open, setOpen] = useState(true)
  return (
    <section style={{ ...card, padding: 20, position: "relative", ...(allowOverflow ? { overflow: "visible" } : {}) }}>
      <div aria-hidden="true" style={{ position: "absolute", top: 0, left: 0, right: 0, height: 2, background: color, borderTopLeftRadius: 18, borderTopRightRadius: 18 }} />
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: open ? 14 : 0 }}>
        <span style={{ display: "inline-flex", color }}>{icon}</span>
        <h2 style={{ fontSize: 16, fontWeight: 600, color: WRN.navy, letterSpacing: -0.2, margin: 0 }}>{title}</h2>
        {typeof count === "number" && (
          <span style={{ fontSize: 10, fontWeight: 900, letterSpacing: 0.4, color: "#FFFFFF", background: color, padding: "2px 8px", borderRadius: 999 }}>{count.toLocaleString()}</span>
        )}
        <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          {open && headerRight}
          {collapsible && <CollapseToggle open={open} onToggle={() => setOpen((v) => !v)} label={title} />}
        </span>
      </div>
      <div style={{ display: open ? "block" : "none" }}>{children}</div>
    </section>
  )
}

/** The company page's sections: an IntelCard with an optional header slot. */
export function CollapsibleSection({ title, count, extra, icon, color = WRN.orange, children }: {
  title: string; count?: string; extra?: ReactNode; icon?: ReactNode; color?: string; children: ReactNode
}) {
  return (
    <IntelCard icon={icon ?? <IconBriefcase />} title={title} color={color}
      headerRight={<>{count && <span style={{ fontSize: 12, color: WRN.muted, fontWeight: 700 }}>{count}</span>}{extra}</>}>
      {children}
    </IntelCard>
  )
}

const tint = (hex: string, alpha: number) => {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

/** Coach Home's phase pill: a quick filter with its count. */
export function QuickPill({ label, n, on, color, onClick }: { label: string; n: number; on: boolean; color: string; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} style={{
      display: "inline-flex", alignItems: "center", gap: 8, padding: "6px 12px", borderRadius: 999,
      border: `${on ? 2 : 1}px solid ${color}`, background: tint(color, on ? 0.22 : 0.1),
      color: WRN.navy, fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit",
      boxShadow: on ? `0 0 0 3px ${tint(color, 0.18)}` : "none",
    }}>
      {label}
      <span style={{ fontSize: 12, fontWeight: 900, color: "#FFFFFF", background: color, borderRadius: 999, minWidth: 20, padding: "1px 7px", textAlign: "center" }}>{n.toLocaleString()}</span>
    </button>
  )
}

/** My active tasks' 7 / 14 / 30 / All switch: orange when on. */
export const RANGES = [{ key: "7", label: "7 days" }, { key: "14", label: "14 days" }, { key: "30", label: "30 days" }, { key: "any", label: "All" }] as const
export type RangeKey = (typeof RANGES)[number]["key"]
export function RangeSwitch({ value, onChange }: { value: string; onChange: (k: RangeKey) => void }) {
  return (
    <div role="group" aria-label="Saved within" style={{ display: "inline-flex", flexWrap: "wrap", padding: 3, borderRadius: 999, background: "rgba(19,41,74,0.035)", border: `1px solid ${WRN.line}` }}>
      {RANGES.map((o) => {
        const on = o.key === value
        return (
          <button key={o.key} type="button" aria-pressed={on} onClick={() => onChange(o.key)} style={{
            border: "none", borderRadius: 999, padding: "5px 12px", fontSize: 12, fontWeight: 800, letterSpacing: 0.2, fontFamily: "inherit",
            cursor: on ? "default" : "pointer", background: on ? WRN.orange : "transparent", color: on ? "#FFFFFF" : WRN.muted,
            transition: "background 120ms ease, color 120ms ease",
          }}>{o.label}</button>
        )
      })}
    </div>
  )
}

// Tabler-style outline icons, as on Coach Home (1.5px stroke, currentColor).
const icon = (paths: ReactNode) => (
  <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>
)
export const IconFilter = () => icon(<path d="M4 4h16v2.172a2 2 0 0 1 -.586 1.414l-4.414 4.414v7l-6 2v-8.5l-4.48 -4.928a2 2 0 0 1 -.52 -1.345v-2.227z" />)
export const IconBriefcase = () => icon(<><path d="M3 7m0 2a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v9a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2z" /><path d="M8 7v-2a2 2 0 0 1 2 -2h4a2 2 0 0 1 2 2v2" /><path d="M12 12l0 .01" /><path d="M3 13a20 20 0 0 0 18 0" /></>)
export const IconBuilding = () => icon(<><path d="M3 21l18 0" /><path d="M9 8l1 0" /><path d="M9 12l1 0" /><path d="M9 16l1 0" /><path d="M14 8l1 0" /><path d="M14 12l1 0" /><path d="M14 16l1 0" /><path d="M5 21v-16a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v16" /></>)
export const IconUsers = () => icon(<><path d="M9 7m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0" /><path d="M3 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /><path d="M21 21v-2a4 4 0 0 0 -3 -3.85" /></>)

/** Saves grouped under This week (since Monday), Last week, Earlier. */
export function weekBucket(iso: string, now = new Date()): "This week" | "Last week" | "Earlier" {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7))
  const t = new Date(iso).getTime()
  if (t >= monday.getTime()) return "This week"
  if (t >= monday.getTime() - 7 * 864e5) return "Last week"
  return "Earlier"
}

/** The Intel header: an orange section label, the title, and its two tabs, Companies and Jobs. */
export function IntelHeader({ active, blurb, action }: { active: "companies" | "jobs"; blurb: string; action?: ReactNode }) {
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
      <nav aria-label="Intel" style={{ display: "flex", alignItems: "center", gap: 24, borderBottom: `1px solid ${WRN.line}` }}>
        {tab("companies", "/dashboard/coach/intel", "Companies")}
        {tab("jobs", "/dashboard/coach/intel/jobs", "Jobs")}
        {action && <span style={{ marginLeft: "auto", paddingBottom: 6 }}>{action}</span>}
      </nav>
      <p style={{ margin: "4px 0 0", color: WRN.navy }}>{blurb}</p>
    </div>
  )
}
