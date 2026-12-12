// GERADO por scripts/build-edge-worker.mjs — não edite à mão.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
// Cliente das funções do banco. O worker não possui chave de serviço: autentica cada chamada com a chave do worker (lwk_…).
type Fetch = typeof fetch;
type Cfg = { supabaseUrl: string; anonKey: string; workerKey: string };
type Job = { id: string; queue: string; kind: string; payload: Record<string, unknown>; attempts: number; trace_id: string };

function makeRpc(cfg: Cfg, f: Fetch = fetch) {
  return async function rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
    const r = await f(`${cfg.supabaseUrl}/rest/v1/rpc/${name}`, {
      method: "POST", headers: { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_key: cfg.workerKey, ...args }), signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new Error(`rpc ${name} falhou (HTTP ${r.status})`);   // não repete o corpo: pode conter dados
    const t = await r.text(); return (t ? JSON.parse(t) : null) as T;
  };
}

// Envio real. Cada função devolve um resultado classificado para a política de retry:
//  ok        -> concluído
//  transient -> seguro tentar de novo (nada foi processado, ou o provedor é idempotente)
//  permanent -> falha definitiva (erro do pedido/credencial)
//  uncertain -> pode ter sido enviado; NÃO repetir automaticamente (evita mensagem duplicada), exige revisão humana
type SendResult = { kind: "ok"; providerId?: string } | { kind: "transient" | "permanent" | "uncertain"; error: string };

async function sendEmail(f: Fetch, p: { secret: string; from: string; to: string; subject: string; body: string; idem: string }): Promise<SendResult> {
  try {
    const r = await f("https://api.resend.com/emails", {
      method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${p.secret}`, "Content-Type": "application/json", "Idempotency-Key": p.idem },
      body: JSON.stringify({ from: p.from, to: [p.to], subject: p.subject, text: p.body }),
    });
    if (r.ok) { const b = (await r.json().catch(() => null)) as { id?: string } | null; return { kind: "ok", providerId: b?.id }; }
    if (r.status === 429 || r.status >= 500) return { kind: "transient", error: `Resend HTTP ${r.status}` };   // Idempotency-Key torna o retry seguro
    return { kind: "permanent", error: `Resend recusou (HTTP ${r.status})` };
  } catch { return { kind: "transient", error: "Resend sem resposta" }; }
}

async function sendWhatsapp(f: Fetch, p: { secret: string; subdomain: string; to: string; body: string }): Promise<SendResult> {
  if (!/^[a-z0-9-]{2,40}$/.test(p.subdomain)) return { kind: "permanent", error: "subdomínio UAZAPI inválido" };
  try {
    const r = await f(`https://${p.subdomain}.uazapi.com/send/text`, {
      method: "POST", signal: AbortSignal.timeout(20_000),
      headers: { token: p.secret, "Content-Type": "application/json" },
      body: JSON.stringify({ number: p.to.replace(/\D/g, ""), text: p.body }),
    });
    if (r.ok) { const b = (await r.json().catch(() => null)) as { id?: string; messageid?: string } | null; return { kind: "ok", providerId: b?.messageid ?? b?.id }; }
    if (r.status === 429) return { kind: "transient", error: "UAZAPI limitou a taxa (429)" };
    if (r.status >= 500) return { kind: "uncertain", error: `UAZAPI HTTP ${r.status}: envio pode ter ocorrido` };
    return { kind: "permanent", error: `UAZAPI recusou (HTTP ${r.status})` };
  } catch { return { kind: "uncertain", error: "UAZAPI sem resposta: envio pode ter ocorrido" }; }
}


type Rpc = <T = unknown>(name: string, args: Record<string, unknown>) => Promise<T>;
type Pre = { action: "send" | "defer" | "block"; reason?: string; retry_s?: number; channel?: "email" | "whatsapp"; to?: string; from?: string; subject?: string; body?: string; secret?: string; line_id?: string; subdomain?: string };
type Stats = { done: number; deferred: number; blocked: number; retried: number; dead: number };

// Processa um lote. Antes de cada envio o banco revalida restrição do contato, disjuntores, integração ativa e linha disponível.
async function processQueue(rpc: Rpc, f: Fetch, queue: "email" | "whatsapp", limit = 5, concurrency = 1): Promise<Stats & { claimed: number }> {
  const s = { done: 0, deferred: 0, blocked: 0, retried: 0, dead: 0, claimed: 0 };
  const jobs = await rpc<Job[]>("worker_claim", { p_queue: queue, p_limit: limit, p_lease_s: 120 });
  s.claimed = (jobs ?? []).length;
  const list = [...(jobs ?? [])];
  // Pool simples: `concurrency` jobs em paralelo (e-mail ~2 por limite do Resend; WhatsApp é ritmado por linha no banco).
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, list.length || 1)) }, async () => {
    for (let j = list.shift(); j; j = list.shift()) await one(j);
  }));
  return s;

  async function one(j: Job) {
    try {
      const pre = await rpc<Pre>("worker_precheck", { p_job: j.id });
      if (pre.action === "block") { await rpc("worker_block", { p_job: j.id, p_reason: pre.reason ?? "bloqueado" }); s.blocked++; return; }
      if (pre.action === "defer") { await rpc("worker_defer", { p_job: j.id, p_reason: pre.reason ?? "adiado", p_secs: pre.retry_s ?? 300 }); s.deferred++; return; }
      let res: SendResult;
      if (pre.channel === "email") res = await sendEmail(f, { secret: pre.secret ?? "", from: pre.from ?? "", to: pre.to ?? "", subject: pre.subject ?? "", body: pre.body ?? "", idem: j.id });
      else res = await sendWhatsapp(f, { secret: pre.secret ?? "", subdomain: pre.subdomain ?? "", to: pre.to ?? "", body: pre.body ?? "" });
      if (res.kind === "ok") { await rpc("worker_complete", { p_job: j.id, p_result: { provider_id: res.providerId ?? null, line_id: pre.line_id ?? null } }); s.done++; }
      else {
        const st = await rpc<string>("worker_fail", { p_job: j.id, p_error: res.error, p_transient: res.kind === "transient" });
        if (st === "dead") s.dead++; else s.retried++;
      }
    } catch (e) {
      // falha ao falar com o banco: o lease expira e o job é retomado depois (sem perda)
      console.error(JSON.stringify({ level: "error", job: j.id, msg: e instanceof Error ? e.message : "erro" }));
    }
  }
}


type EdgeEnv = { supabaseUrl: string; anonKey: string; workerKey: string; budgetMs?: number };

// Uma invocação = vários lotes até a fila esvaziar ou o orçamento de tempo acabar (padrão 20 s; o agendador chama a cada 30 s).
// Invocações sobrepostas são seguras: o banco entrega cada job a um só worker (SKIP LOCKED + lease).
async function runBatch(env: EdgeEnv, f: Fetch, now: () => number = Date.now) {
  const rpc = makeRpc({ supabaseUrl: env.supabaseUrl, anonKey: env.anonKey, workerKey: env.workerKey }, f);
  const deadline = now() + (env.budgetMs ?? 20_000);
  const total = { done: 0, deferred: 0, blocked: 0, retried: 0, dead: 0, claimed: 0, rounds: 0 };
  do {
    total.rounds++;
    // e-mail: concorrência 2 (limite padrão do Resend = 2 req/s); WhatsApp: o ritmo por número é controlado no banco.
    const [e, w] = await Promise.all([processQueue(rpc, f, "email", 4, 2), processQueue(rpc, f, "whatsapp", 10, 5)]);
    for (const r of [e, w]) for (const k of ["done", "deferred", "blocked", "retried", "dead", "claimed"] as const) total[k] += r[k];
    if (e.claimed + w.claimed === 0 || e.claimed + w.claimed === e.deferred + w.deferred) break;   // nada novo para fazer agora
  } while (now() < deadline);
  await rpc("worker_heartbeat", { p_info: { runtime: "supabase-edge", at: new Date().toISOString(), ...total } });
  return total;
}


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
