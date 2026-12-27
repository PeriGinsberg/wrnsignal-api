"use client"

import { use } from "react"
import { JobCompanyView } from "./JobCompanyView"

// /dashboard/network/job/[applicationId]: where Networking on the JobFit job
// bar lands. A coach opens the same page with ?client_profile_id=.
export default function NetworkJobPage({ params }: { params: Promise<{ applicationId: string }> }) {
  const { applicationId } = use(params)
  return <JobCompanyView applicationId={applicationId} />
}
