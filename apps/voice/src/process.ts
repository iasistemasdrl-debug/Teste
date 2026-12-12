import { sipRegisterTest, type SipResult } from "./sip";

type Rpc = <T = unknown>(name: string, args: Record<string, unknown>) => Promise<T>;
export type Outcome = "none" | "interested" | "not_interested" | "callback" | "optout" | "wrong_number" | "handoff";
export type DialReq = { callId: string; to: string; from: string; line: { id: string; host: string; port: number; transport: string; username: string; secret: string } };
export type CallEvents = { ringing(providerCallId?: string): Promise<void>; answered(): Promise<void> };
export type CallResult = { status: "completed" | "no_answer" | "busy" | "failed" | "voicemail"; outcome?: Outcome; durationS: number; cause: string; transient?: boolean };
// Motor de chamadas (mídia + conversa da Lara). Ainda NÃO existe implementação real: ver README.
export interface VoiceEngine { name: string; dial(req: DialReq, ev: CallEvents): Promise<CallResult> }

type J = { id: string; kind: string };
type Pre = { action: "dial" | "defer" | "block"; reason?: string; retry_s?: number; call_id?: string; to?: string; from?: string; line?: DialReq["line"] };
type Ctx = { action: "test" | "block"; reason?: string; host?: string; port?: number; transport?: string; username?: string; secret?: string };
export type Deps = { rpc: Rpc; engine: VoiceEngine | null; sipTest?: (c: Parameters<typeof sipRegisterTest>[0]) => Promise<SipResult>; limit?: number; concurrency?: number };

const log = (o: object) => console.error(JSON.stringify({ level: "error", ...o }));

export async function processVoice(d: Deps) {
  const s = { claimed: 0, dialed: 0, tested: 0, deferred: 0, blocked: 0, failed: 0 };
  const jobs = await d.rpc<J[]>("worker_claim", { p_queue: "voice", p_limit: d.limit ?? 5, p_lease_s: 900 });
  s.claimed = (jobs ?? []).length;
  const list = [...(jobs ?? [])];
  await Promise.all(Array.from({ length: Math.max(1, Math.min(d.concurrency ?? 2, list.length || 1)) }, async () => { for (let j = list.shift(); j; j = list.shift()) await one(j); }));
  return s;

  async function one(j: J) {
    try {
      if (j.kind === "sip.test") return await sipTest(j);
      if (j.kind === "call.dial") return await dial(j);
      await d.rpc("worker_block", { p_job: j.id, p_reason: "tipo de job de voz desconhecido" }); s.blocked++;
    } catch (e) { s.failed++; log({ job: j.id, msg: e instanceof Error ? e.message : "erro" }); }   // lease expira; chamada incerta nunca é rediscada (ver precheck)
  }

  async function sipTest(j: J) {
    const c = await d.rpc<Ctx>("worker_sip_test_context", { p_job: j.id });
    if (c.action !== "test") { await d.rpc("worker_block", { p_job: j.id, p_reason: c.reason ?? "bloqueado" }); s.blocked++; return; }
    const r = await (d.sipTest ?? sipRegisterTest)({ host: c.host ?? "", port: c.port ?? 5060, transport: c.transport ?? "udp", username: c.username ?? "", password: c.secret ?? "" });
    await d.rpc("worker_line_check", { p_job: j.id, p_ok: r.ok, p_message: r.message }); s.tested++;
  }

  async function dial(j: J) {
    if (!d.engine) { await d.rpc("worker_defer", { p_job: j.id, p_reason: "motor de chamadas não configurado neste gateway", p_secs: 300 }); s.deferred++; return; }
    const pre = await d.rpc<Pre>("worker_call_precheck", { p_job: j.id });
    if (pre.action === "block") { await d.rpc("worker_block", { p_job: j.id, p_reason: pre.reason ?? "bloqueado" }); s.blocked++; return; }
    if (pre.action === "defer") { await d.rpc("worker_defer", { p_job: j.id, p_reason: pre.reason ?? "adiado", p_secs: pre.retry_s ?? 300 }); s.deferred++; return; }
    const callId = pre.call_id!; const t0 = Date.now(); let res: CallResult;
    try {
      res = await d.engine.dial({ callId, to: pre.to!, from: pre.from!, line: pre.line! }, {
        ringing: async (pid) => { await d.rpc("worker_call_update", { p_job: j.id, p_call: callId, p_status: "ringing", p_provider_call_id: pid ?? null }); },
        answered: async () => { await d.rpc("worker_call_update", { p_job: j.id, p_call: callId, p_status: "answered" }); },
      });
    } catch (e) { res = { status: "failed", durationS: Math.round((Date.now() - t0) / 1000), cause: e instanceof Error ? e.message.slice(0, 100) : "erro do motor", transient: false }; }
    await d.rpc("worker_call_finish", { p_job: j.id, p_call: callId, p_status: res.status, p_outcome: res.outcome ?? "none", p_duration_s: res.durationS, p_cause: res.cause, p_transient: !!res.transient });
    s.dialed++;
  }
}
