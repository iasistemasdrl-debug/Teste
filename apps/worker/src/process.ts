import type { Fetch, Job } from "./rpc";
import { sendEmail, sendWhatsapp, type SendResult } from "./providers";

type Rpc = <T = unknown>(name: string, args: Record<string, unknown>) => Promise<T>;
type Pre = { action: "send" | "defer" | "block"; reason?: string; retry_s?: number; channel?: "email" | "whatsapp"; to?: string; from?: string; subject?: string; body?: string; secret?: string; line_id?: string; subdomain?: string };
export type Stats = { done: number; deferred: number; blocked: number; retried: number; dead: number };

// Processa um lote. Antes de cada envio o banco revalida restrição do contato, disjuntores, integração ativa e linha disponível.
export async function processQueue(rpc: Rpc, f: Fetch, queue: "email" | "whatsapp", limit = 5, concurrency = 1): Promise<Stats & { claimed: number }> {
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
