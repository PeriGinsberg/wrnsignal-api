"use client"

import { T, eyebrow, card, selectDark, selectDarkOption } from "../../../../lib/dashboard-theme"

export type CompanyChoice = {
  name: string
  rows: number
  suggestions: { id: string; name: string; reason: "name" | "domain" | "name_and_domain" }[]
  /** An existing company id, "create", or null while unanswered. */
  choice: string | null
}

const REASON: Record<CompanyChoice["suggestions"][number]["reason"], string> = {
  name: "similar name",
  domain: "same email domain",
  name_and_domain: "similar name, same email domain",
}

// Workbook companies that are not on the board by name but look like one that
// is. Asked once per name; nothing is pre-chosen, because a wrong guess here is
// how contacts ended up at the wrong company.
export function CompanyChoices({ questions, boardName, busy, onAnswer }: {
  questions: CompanyChoice[]
  boardName: string | null
  busy: boolean
  onAnswer: (name: string, value: string) => void
}) {
  return (
    <div style={{ ...card, marginTop: 24, padding: 16, borderColor: T.BORDER_SOFT }} data-testid="company-choices">
      <div style={{ ...eyebrow, color: T.MUTED, marginBottom: 6 }}>Confirm companies</div>
      <div style={{ fontSize: 13, color: T.MUTED, marginBottom: 12 }}>
        These names are not on {boardName ? `${boardName}'s` : "the"} board exactly, but look like a company that is. Choose once per name. A match is remembered, so the next import files it without asking.
      </div>
      {questions.map((q) => (
        <div key={q.name} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", padding: "8px 0", borderTop: `1px solid ${T.BORDER_SOFT}` }}>
          <div style={{ flex: "1 1 260px", fontSize: 13.5, color: T.TEXT }}>
            <strong>{q.name}</strong>
            <span style={{ color: T.DIM }}> · {q.rows} contact{q.rows === 1 ? "" : "s"}</span>
          </div>
          <select
            value={q.choice ?? ""}
            onChange={(e) => onAnswer(q.name, e.target.value)}
            disabled={busy}
            aria-label={`Company for ${q.name}`}
            data-testid="company-choice"
            style={{ ...selectDark, minWidth: 320, height: 34, borderColor: q.choice ? undefined : T.WRN_ORANGE }}
          >
            <option value="" disabled style={selectDarkOption}>Choose…</option>
            {q.suggestions.map((s) => (
              <option key={s.id} value={s.id} style={selectDarkOption}>Match to {s.name} ({REASON[s.reason]})</option>
            ))}
            <option value="create" style={selectDarkOption}>Create new: {q.name}</option>
          </select>
        </div>
      ))}
    </div>
  )
}
