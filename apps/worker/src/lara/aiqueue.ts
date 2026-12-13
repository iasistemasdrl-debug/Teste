import { anthropicProvider } from "./provider";
import { laraTurn } from "./turn";
import { evaluateConversation } from "./eval";
import type { Msg } from "./provider";
import { withKnowledge, withContact, type KbSource } from "./prompt";

type Rpc = <T = unknown>(name: string, args: Record<string, unknown>) => Promise<T>;
type Ctx = { action: "run" | "skip" | "defer"; reason?: string; retry_s?: number; system?: string; prompt_version_id?: string; model?: string; judge_model?: string; audit_pct?: number; history?: Msg[]; inbound?: string; secret?: string; kb?: KbSource[]; contact_name?: string };
type J = { id: string };

// Fila "ai": a Lara responde mensagens recebidas. A resposta NÃO é enviada daqui: vira mensagem "queued" e passa pelo envio normal
// (restrição do contato, disjuntores, linha/ritmo) — nenhum caminho novo para enviar.
export async function processAi(rpc: Rpc, f: typeof fetch, rand: () => number = Math.random, limit = 3, concurrency = 3) {
  const s = { done: 0, deferred: 0, skipped: 0, failed: 0, claimed: 0 };
  const jobs = await rpc<J[]>("worker_claim", { p_queue: "ai", p_limit: limit, p_lease_s: 120 });
  s.claimed = (jobs ?? []).length;
  const list = [...(jobs ?? [])];
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, list.length || 1)) }, async () => { for (let j = list.shift(); j; j = list.shift()) await one(j); }));
  return s;

  async function one(j: J) {
    try {
      const c = await rpc<Ctx>("worker_ai_context", { p_job: j.id });
      if (c.action === "skip") { await rpc("worker_block", { p_job: j.id, p_reason: c.reason ?? "ignorado" }); s.skipped++; return; }
      if (c.action === "defer") { await rpc("worker_defer", { p_job: j.id, p_reason: c.reason ?? "adiado", p_secs: c.retry_s ?? 120 }); s.deferred++; return; }
      const lara = anthropicProvider(c.secret ?? "", c.model ?? "claude-haiku-5-5", f);
      const t = await laraTurn(lara, withContact(withKnowledge(c.system ?? "", c.kb), c.contact_name), c.history ?? [], c.inbound ?? "");
      let evaluation: unknown = null; let judgeTok = { inTok: 0, outTok: 0 };
      if (rand() * 100 < (c.audit_pct ?? 100)) {
        const judge = anthropicProvider(c.secret ?? "", c.judge_model ?? c.model ?? "claude-haiku-5-5", f);
        const tr = [...(c.history ?? []).map((m) => ({ who: (m.role === "assistant" ? "lara" : "contato") as "lara" | "contato", text: m.content })), { who: "contato" as const, text: c.inbound ?? "" }, { who: "lara" as const, text: t.reply }];
        const ev = await evaluateConversation(judge, tr); judgeTok = { inTok: ev.inTok, outTok: ev.outTok }; evaluation = ev;
      }
      await rpc("worker_ai_commit", { p_job: j.id, p_r: { reply: t.reply, action: t.action, via: t.via, violations: t.violations, in_tokens: t.inTok + judgeTok.inTok, out_tokens: t.outTok + judgeTok.outTok, ms: t.ms, model: c.model, judge_model: c.judge_model, prompt_version_id: c.prompt_version_id, evaluation } });
      s.done++;
    } catch (e) { s.failed++; console.error(JSON.stringify({ level: "error", job: j.id, msg: e instanceof Error ? e.message : "erro" })); }   // lease expira e o job volta
  }
}
