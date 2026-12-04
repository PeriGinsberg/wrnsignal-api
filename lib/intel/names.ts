// lib/intel/names.ts
//
// Words that are not part of a company's name: legal forms, and "careers" /
// "jobs" from careers-site names. Shared by the sync's name cleanup
// (lib/intel/plan.ts clean) and the Company Intel display name
// (lib/intel/view.ts displayName). Kept apart from plan.ts so the browser
// bundle does not pull the sync's rules in.
export const LEGAL_WORDS = new Set(["inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation", "co", "company",
  "plc", "lp", "llp", "pllc", "pc", "sa", "ag", "gmbh", "nv", "bv", "na", "usa", "us", "careers", "career", "jobs"])
