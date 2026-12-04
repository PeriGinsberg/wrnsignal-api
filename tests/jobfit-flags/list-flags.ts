// Read-only: list jobfit_flags rows. No writes.
// Creds come from the environment: PROD_SUPABASE_URL + PROD_SUPABASE_SERVICE_ROLE_KEY,
// else SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) + SUPABASE_SERVICE_ROLE_KEY.
//
//   npx tsx tests/jobfit-flags/list-flags.ts          # latest 10
//   npx tsx tests/jobfit-flags/list-flags.ts 3        # flag #3 in full
//   npx tsx tests/jobfit-flags/list-flags.ts <uuid>   # same, by id
import { createClient } from "@supabase/supabase-js";

const url = process.env.PROD_SUPABASE_URL || process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.PROD_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("set PROD_SUPABASE_URL and PROD_SUPABASE_SERVICE_ROLE_KEY first");
console.log(`project: ${new URL(url).hostname.split(".")[0]}\n`);

const sb = createClient(url, key, { auth: { persistSession: false } });
const id = process.argv[2];

async function main() {
  if (id) {
    const col = /^\d+$/.test(id) ? "flag_number" : "id";
    const { data, error } = await sb.from("jobfit_flags").select("*").eq(col, id).single();
    if (error) throw error;
    const { job_description, result_json, latest_result_json, ...rest } = data;
    console.log(rest);
    console.log(`job_description: ${job_description?.length ?? 0} chars`);
    console.log(`result_json: ${result_json ? `decision=${result_json.decision} score=${result_json.score}` : "null"}`);
    console.log(`latest_result_json: ${latest_result_json ? `decision=${latest_result_json.decision} score=${latest_result_json.score}` : "null"}`);
    return;
  }

  const { data, error } = await sb
    .from("jobfit_flags")
    .select("id, flag_number, created_at, status, decision, score, job_title, company_name, job_url, note, rerun_at, sent_at, client_profile_id, flagged_by_profile_id, persona_id")
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) throw error;

  const ids = [...new Set(data.flatMap((r) => [r.client_profile_id, r.flagged_by_profile_id]).filter(Boolean))];
  const { data: people, error: pErr } = await sb.from("client_profiles").select("id, name, email").in("id", ids);
  if (pErr) throw pErr;
  const who = (pid: string | null) => {
    const p = people?.find((x) => x.id === pid);
    return p ? `${p.name ?? "?"} <${p.email}>` : pid ?? "-";
  };

  console.log(`${data.length} flag(s)\n`);
  for (const r of data) {
    console.log(`#${r.flag_number}  ${r.id}  ${r.created_at}  [${r.status}]  ${r.decision ?? "-"} ${r.score ?? "-"}`);
    console.log(`  ${r.job_title} @ ${r.company_name}  ${r.job_url ?? "(no url)"}`);
    console.log(`  client: ${who(r.client_profile_id)}   flagged by: ${who(r.flagged_by_profile_id)}   persona: ${r.persona_id ?? "-"}`);
    console.log(`  note: ${r.note ?? "-"}`);
    console.log(`  rerun_at: ${r.rerun_at ?? "-"}   sent_at: ${r.sent_at ?? "-"}\n`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
