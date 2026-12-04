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
