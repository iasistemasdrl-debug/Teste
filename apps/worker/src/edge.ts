import { makeRpc, type Fetch } from "./rpc";
import { processQueue } from "./process";
import { processAi } from "./lara/aiqueue";

export type EdgeEnv = { supabaseUrl: string; anonKey: string; workerKey: string; budgetMs?: number };

// Uma invocação = vários lotes até a fila esvaziar ou o orçamento de tempo acabar (padrão 20 s; o agendador chama a cada 30 s).
// Invocações sobrepostas são seguras: o banco entrega cada job a um só worker (SKIP LOCKED + lease).
export async function runBatch(env: EdgeEnv, f: Fetch, now: () => number = Date.now) {
  const rpc = makeRpc({ supabaseUrl: env.supabaseUrl, anonKey: env.anonKey, workerKey: env.workerKey }, f);
  const deadline = now() + (env.budgetMs ?? 20_000);
  const total = { done: 0, deferred: 0, blocked: 0, retried: 0, dead: 0, claimed: 0, rounds: 0, ai: 0 };
  do {
    total.rounds++;
    // e-mail: concorrência 2 (limite padrão do Resend = 2 req/s); WhatsApp: o ritmo por número é controlado no banco.
    const [e, w, a] = await Promise.all([processQueue(rpc, f, "email", 4, 2), processQueue(rpc, f, "whatsapp", 10, 5), processAi(rpc, f)]);
    for (const r of [e, w]) for (const k of ["done", "deferred", "blocked", "retried", "dead", "claimed"] as const) total[k] += r[k];
    total.ai += a.done; total.claimed += a.claimed;
    const got = e.claimed + w.claimed + a.claimed;
    if (got === 0 || got === e.deferred + w.deferred + a.deferred) break;   // nada novo para fazer agora
  } while (now() < deadline);
  await rpc("worker_heartbeat", { p_info: { runtime: "supabase-edge", at: new Date().toISOString(), ...total } });
  return total;
}
