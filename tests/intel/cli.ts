// tests/intel/cli.ts
// Command-line plumbing for the intel scripts: --target and the credential
// guard. Credentials come from the shell, never a .env file.

import { createClient, type SupabaseClient } from "@supabase/supabase-js"

export const REFS = { dev: "zydrqckpwidipwbhrfgd", prod: "ejhnokcnahauvrcbcmic" } as const
export type Target = keyof typeof REFS
export const arg = (n: string) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : undefined)

export function connect(): { db: SupabaseClient; target: Target; url: string } {
  const target = arg("--target") as Target
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!target || !REFS[target]) throw new Error("Pass --target dev or --target prod")
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the shell")
  if (!url.includes(REFS[target])) throw new Error(`--target ${target} but SUPABASE_URL is ${url}. Aborting.`)
  return { db: createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }), target, url }
}
