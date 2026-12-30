// "Not applied": this job is Networking only, so nobody has applied to it and
// no message should say so. Shown wherever a coach or the client looks at the
// job or writes to someone at its company. Read from the job's live status,
// never stored, so moving the job to Applied removes it everywhere.

import { LIGHT as S } from "../../lib/theme/surfaces"

export function NotAppliedFlag() {
  return (
    <span
      data-testid="not-applied-flag"
      title="Networking only: they have not applied to this job."
      style={{
        display: "inline-block", background: S.meaning.attention.fill, color: S.meaning.attention.ink,
        borderRadius: 999, padding: "2px 10px", fontSize: 12, fontWeight: 800, lineHeight: "18px", whiteSpace: "nowrap",
      }}
    >
      Not applied
    </span>
  )
}
