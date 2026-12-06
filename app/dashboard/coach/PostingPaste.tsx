"use client"

// The "we couldn't read this job posting" popup and the paste box behind it,
// shared by the coach's Source a Job form (clients/[clientId]/page.tsx) and the
// Intel "Add a job" form (intel/AddPanel.tsx). Moved here unchanged from the
// Source a Job form. Any site /api/parse-job-url can't read (LinkedIn, Indeed, a
// bot wall, a page with no readable description) gets the popup; the coach
// opens the posting, copies the page and pastes it into the box, which goes to
// /api/parse-job-text.

import { T, textarea, btnPrimary, btnSecondary, card, eyebrow } from "../../../lib/dashboard-theme"
import { TYPE } from "../../../lib/theme/surfaces"
import { SavingSpinner } from "./SavingSpinner"

/** Explains the cut/paste workaround and offers to open the posting (window.open stays on the click, so popup blockers allow it). */
export function BlockedPostingPopup({ url, onClose }: { url: string; onClose: () => void }) {
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: "rgba(0,0,0,0.6)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
    >
      <div style={{ ...card, padding: 28, maxWidth: 460, width: "100%", textAlign: "center" }}>
        <div style={{ ...eyebrow, color: T.INK_EMPHASIS, fontSize: TYPE.micro, marginBottom: 10 }}>PASTE THE POSTING</div>
        <div style={{ fontSize: 18, fontWeight: 900, color: T.TEXT, marginBottom: 12 }}>
          We couldn&apos;t read this job posting
        </div>
        <p style={{ fontSize: TYPE.secondary, color: T.MUTED, lineHeight: "20px", marginBottom: 20, textAlign: "left" }}>
          This site blocks automated access to its job postings. To continue, open the
          posting, copy the whole page, and paste it below.
        </p>
        <div style={{ display: "flex", gap: 10 }}>
          <button
            onClick={() => { window.open(url.trim(), "_blank"); onClose() }}
            style={{ ...btnPrimary, flex: 1, fontSize: TYPE.secondary, padding: "11px 16px" }}
          >
            Open Job Posting
          </button>
          <button
            onClick={onClose}
            style={{ ...btnSecondary, flex: 1, fontSize: TYPE.secondary, padding: "11px 16px" }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

/** The paste box shown once the popup is closed. */
export function PastePostingBox({ text, onText, busy, onParse }: { text: string; onText: (t: string) => void; busy: boolean; onParse: () => void }) {
  return (
    <div style={{
      background: "rgba(253,186,40,0.08)", border: "1px solid rgba(253,186,40,0.3)",
      borderRadius: 14, padding: 20, marginBottom: 20,
    }}>
      <div style={{ ...eyebrow, color: T.INK_EMPHASIS, fontSize: TYPE.micro, marginBottom: 8 }}>PASTE MANUALLY</div>
      <p style={{ fontSize: TYPE.secondary, color: T.MUTED, marginBottom: 12, lineHeight: "18px" }}>
        This site blocks automated access. Open the job posting in your browser, select all the text (Ctrl+A / Cmd+A), copy it, and paste it below.
      </p>
      <textarea
        style={{
          ...textarea,
          minHeight: 120,
          marginBottom: 10,
          opacity: busy ? 0.5 : 1,
          pointerEvents: busy ? "none" : "auto",
          transition: "opacity 120ms ease",
        }}
        placeholder="Paste the full job page text here..."
        value={text}
        onChange={(e) => onText(e.target.value)}
      />
      <button
        onClick={onParse}
        disabled={busy || !text.trim()}
        style={{ ...btnSecondary, fontSize: TYPE.secondary, padding: "8px 18px", opacity: busy || !text.trim() ? 0.5 : 1, display: "inline-flex", alignItems: "center", gap: 6 }}
      >
        {busy && <SavingSpinner />}
        {busy ? "Parsing..." : "Parse Text →"}
      </button>
    </div>
  )
}
