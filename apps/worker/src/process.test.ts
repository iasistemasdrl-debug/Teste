import { describe, it, expect, vi } from "vitest";
import { processQueue } from "./process";

const job = { id: "j1", queue: "email", kind: "message.send", payload: {}, attempts: 1, trace_id: "t" };
function setup(pre: object, http: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: string[] = [];
  const rpc = vi.fn(async (name: string) => { calls.push(name); if (name === "worker_claim") return [job]; if (name === "worker_precheck") return pre; if (name === "worker_fail") return "queued"; return null; });
  const f = vi.fn(async (u: any, i: any) => http(String(u), i)) as unknown as typeof fetch;
  return { rpc: rpc as any, f, calls };
}
const send = { action: "send", channel: "email", to: "a@b.com", from: "L <l@x.com>", subject: "s", body: "oi", secret: "re_k" };

describe("worker", () => {
  it("envia e-mail com Idempotency-Key = id do job e conclui", async () => {
    let hdr: any; const t = setup(send, (_u, i) => { hdr = i.headers; return new Response('{"id":"re_1"}', { status: 200 }); });
    const s = await processQueue(t.rpc, t.f, "email"); expect(s.done).toBe(1); expect(hdr["Idempotency-Key"]).toBe("j1"); expect(t.calls).toContain("worker_complete");
  });
  it("bloqueio do banco: nenhum HTTP é feito", async () => {
    const t = setup({ action: "block", reason: "restrição" }, () => { throw new Error("não deveria chamar"); });
    const s = await processQueue(t.rpc, t.f, "email"); expect(s.blocked).toBe(1); expect(t.f).not.toHaveBeenCalled();
  });
  it("adiado (disjuntor): sem HTTP", async () => {
    const t = setup({ action: "defer", reason: "disjuntor" }, () => { throw new Error("x"); });
    expect((await processQueue(t.rpc, t.f, "email")).deferred).toBe(1); expect(t.f).not.toHaveBeenCalled();
  });
  it("5xx do Resend é transitório (retry)", async () => {
    const t = setup(send, () => new Response("", { status: 503 }));
    const s = await processQueue(t.rpc, t.f, "email"); expect(s.retried).toBe(1);
    expect(t.rpc).toHaveBeenCalledWith("worker_fail", expect.objectContaining({ p_transient: true }));
  });
  it("401 do Resend é definitivo", async () => {
    const t = setup(send, () => new Response("", { status: 401 }));
    await processQueue(t.rpc, t.f, "email"); expect(t.rpc).toHaveBeenCalledWith("worker_fail", expect.objectContaining({ p_transient: false }));
  });
  it("WhatsApp sem resposta é incerto: não repete", async () => {
    const t = setup({ action: "send", channel: "whatsapp", to: "+5511999990000", body: "oi", secret: "tk", subdomain: "minha", line_id: "L1" }, () => { throw new Error("timeout"); });
    await processQueue(t.rpc, t.f, "whatsapp"); expect(t.rpc).toHaveBeenCalledWith("worker_fail", expect.objectContaining({ p_transient: false }));
  });
  it("WhatsApp envia só dígitos e registra a linha usada", async () => {
    let body: any; const t = setup({ action: "send", channel: "whatsapp", to: "+5511999990000", body: "oi", secret: "tk", subdomain: "minha", line_id: "L1" }, (_u, i) => { body = JSON.parse(String(i.body)); return new Response('{"messageid":"m1"}', { status: 200 }); });
    await processQueue(t.rpc, t.f, "whatsapp");
    expect(body.number).toBe("5511999990000"); expect(t.rpc).toHaveBeenCalledWith("worker_complete", expect.objectContaining({ p_result: { provider_id: "m1", line_id: "L1" } }));
  });
  it("subdomínio malicioso não gera requisição", async () => {
    const t = setup({ action: "send", channel: "whatsapp", to: "+55119", body: "x", secret: "t", subdomain: "evil.com/x" }, () => { throw new Error("x"); });
    await processQueue(t.rpc, t.f, "whatsapp"); expect(t.f).not.toHaveBeenCalled();
  });
  it("erro de banco não derruba o lote", async () => {
    const rpc = vi.fn(async (n: string) => { if (n === "worker_claim") return [job, { ...job, id: "j2" }]; throw new Error("db"); });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(processQueue(rpc as any, fetch, "email")).resolves.toBeTruthy(); spy.mockRestore();
  });
});

import { runBatch } from "./edge";
describe("edge runBatch", () => {
  it("esvazia a fila, registra heartbeat e para sem trabalho", async () => {
    let n = 0; const calls: string[] = [];
    const f = vi.fn(async (u: any, i: any) => {
      const name = String(u).split("/rpc/")[1]; calls.push(name); const q = JSON.parse(String(i.body));
      if (name === "worker_claim") { n++; return Response.json(n === 1 && q.p_queue === "email" ? [{ ...job, id: "j9" }] : []); }
      if (name === "worker_precheck") return Response.json({ action: "block", reason: "x" });
      return Response.json(null);
    }) as unknown as typeof fetch;
    const t = await runBatch({ supabaseUrl: "https://x", anonKey: "k", workerKey: "w" }, f);
    expect(t.blocked).toBe(1); expect(calls).toContain("worker_heartbeat"); expect(t.rounds).toBeLessThanOrEqual(2);
  });
  it("respeita o orçamento de tempo quando só há adiamentos", async () => {
    const f = vi.fn(async (u: any, i: any) => { const name = String(u).split("/rpc/")[1]; if (name === "worker_claim") return Response.json(JSON.parse(String(i?.body ?? "{}")).p_queue === "ai" ? [] : [job]); if (name === "worker_precheck") return Response.json({ action: "defer", reason: "linha em ritmo" }); return Response.json(null); }) as unknown as typeof fetch;
    const t = await runBatch({ supabaseUrl: "https://x", anonKey: "k", workerKey: "w", budgetMs: 1000 }, f);
    expect(t.rounds).toBe(1);   // todos adiados: não gira em falso
  });
});
