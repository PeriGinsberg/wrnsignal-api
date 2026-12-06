// lib/readOnlyPreview.ts
// Read-only preview mode (see proxy.ts): on only for a deployment started with
// INTEL_READ_ONLY_PREVIEW=true, and never on production.
export const readOnlyPreview = () => process.env.INTEL_READ_ONLY_PREVIEW === "true" && process.env.VERCEL_ENV !== "production"
