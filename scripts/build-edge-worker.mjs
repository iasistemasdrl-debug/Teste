// Gera supabase/functions/worker/index.ts a partir de apps/worker/src (mesma lógica testada), para rodar como Edge Function (Deno).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const parts = ["rpc", "providers", "process", "lara/guard", "lara/prompt", "lara/provider", "lara/turn", "lara/eval", "lara/aiqueue", "edge"].map((n) =>
  readFileSync(`apps/worker/src/${n}.ts`, "utf8").split("\n").filter((l) => !/^import .* from "\.\.?\//.test(l)).join("\n").replace(/^export /gm, ""));
const handler = `
async function sha256hex(s: string) { const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join(""); }
function same(a: string, b: string) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

Deno.serve(async (req: Request) => {
  const key = Deno.env.get("WORKER_KEY");
  if (!key) return json({ error: "WORKER_KEY não configurada" }, 503);
  // Autenticação do agendador: o pg_cron envia o hash SHA-256 da chave do worker (lido do banco); sem segredo extra para guardar.
  if (!same(req.headers.get("x-cron-token") ?? "", await sha256hex(key))) return json({ error: "não autorizado" }, 401);
  try {
    return json(await runBatch({ supabaseUrl: Deno.env.get("SUPABASE_URL")!, anonKey: Deno.env.get("SUPABASE_ANON_KEY")!, workerKey: key }, fetch));
  } catch (e) {
    console.error(JSON.stringify({ level: "error", msg: e instanceof Error ? e.message : "erro" }));
    return json({ error: "falha ao processar" }, 500);
  }
});
`;
mkdirSync("supabase/functions/worker", { recursive: true });
writeFileSync("supabase/functions/worker/index.ts", `// GERADO por scripts/build-edge-worker.mjs — não edite à mão.\nimport "jsr:@supabase/functions-js/edge-runtime.d.ts";\n${parts.join("\n")}\n${handler}`);
