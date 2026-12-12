import { describe, it, expect } from "vitest";
import dgram from "node:dgram";
import { createHash } from "node:crypto";
import { sipRegisterTest, parseDigest, digestResponse } from "./sip";
import { processVoice, type VoiceEngine, type CallResult } from "./process";

const md5 = (s: string) => createHash("md5").update(s).digest("hex");

// Registrador SIP falso (UDP) com Digest, só para teste local.
function fakeRegistrar(opts: { user: string; pass: string; silent?: boolean }) {
  return new Promise<{ port: number; close: () => void; seen: string[] }>((resolve) => {
    const srv = dgram.createSocket("udp4"); const nonce = "abc123nonce"; const seen: string[] = [];
    srv.on("message", (b, rinfo) => {
      if (opts.silent) return;
      const m = b.toString(); const h = (n: string) => m.split("\r\n").find((l) => l.toLowerCase().startsWith(n.toLowerCase() + ":"))?.slice(n.length + 1).trim() ?? "";
      const cseq = h("CSeq"), expires = h("Expires"); seen.push(`${cseq} exp=${expires}`);
      const base = [`Via: ${h("Via")}`, `From: ${h("From")}`, `To: ${h("To")};tag=srv`, `Call-ID: ${h("Call-ID")}`, `CSeq: ${cseq}`, "Content-Length: 0", "", ""];
      const reply = (line: string, extra: string[] = []) => srv.send([line, ...base.slice(0, 4), ...extra, ...base.slice(4)].join("\r\n"), rinfo.port, rinfo.address);
      const auth = h("Authorization");
      if (!auth) return reply("SIP/2.0 401 Unauthorized", [`WWW-Authenticate: Digest realm="lara.test", nonce="${nonce}", algorithm=MD5, qop="auth"`]);
      const d = parseDigest(auth);
      const expected = md5(`${md5(`${opts.user}:lara.test:${opts.pass}`)}:${nonce}:${d.nc}:${d.cnonce}:auth:${md5(`REGISTER:${d.uri}`)}`);
      reply(d.response === expected && d.username === opts.user ? "SIP/2.0 200 OK" : "SIP/2.0 403 Forbidden");
    });
    srv.bind(0, "127.0.0.1", () => resolve({ port: srv.address().port, close: () => srv.close(), seen }));
  });
}

describe("registro SIP (Digest sobre UDP)", () => {
  it("calcula o exemplo da RFC 2617 (sem qop)", () => {
    // RFC 2617 §3.5 usa GET; aqui conferimos a fórmula com valores conhecidos
    const r = digestResponse({ user: "Mufasa", pass: "Circle Of Life", realm: "testrealm@host.com", nonce: "dcd98b7102dd2f0e8b11d0f600bfb0c093", uri: "/dir/index.html", method: "GET" });
    expect(r).toBe(md5(`${md5("Mufasa:testrealm@host.com:Circle Of Life")}:dcd98b7102dd2f0e8b11d0f600bfb0c093:${md5("GET:/dir/index.html")}`));
    expect(parseDigest('Digest realm="r", nonce="n", qop="auth", algorithm=MD5').qop).toBe("auth");
  });
  it("aceita credenciais corretas e desfaz o registro (Expires: 0)", async () => {
    const s = await fakeRegistrar({ user: "u1", pass: "segredo-ok" });
    const r = await sipRegisterTest({ host: "127.0.0.1", port: s.port, transport: "udp", username: "u1", password: "segredo-ok", timeoutMs: 2000 });
    await new Promise((x) => setTimeout(x, 100)); s.close();
    expect(r.ok).toBe(true); expect(s.seen[0]).toContain("1 REGISTER"); expect(s.seen).toContain("3 REGISTER exp=0");
  });
  it("recusa senha errada sem vazar a senha na mensagem", async () => {
    const s = await fakeRegistrar({ user: "u1", pass: "certa" });
    const r = await sipRegisterTest({ host: "127.0.0.1", port: s.port, transport: "udp", username: "u1", password: "errada-123", timeoutMs: 2000 }); s.close();
    expect(r.ok).toBe(false); expect(r.message).toMatch(/credenciais recusadas/); expect(r.message).not.toContain("errada-123");
  });
  it("timeout, transporte não suportado e host inválido", async () => {
    const s = await fakeRegistrar({ user: "u", pass: "p", silent: true });
    const t = await sipRegisterTest({ host: "127.0.0.1", port: s.port, transport: "udp", username: "u", password: "p", timeoutMs: 300 }); s.close();
    expect(t.ok).toBe(false); expect(t.message).toMatch(/timeout/);
    expect((await sipRegisterTest({ host: "127.0.0.1", port: 5060, transport: "tls", username: "u", password: "p" })).message).toMatch(/somente UDP/);
    expect((await sipRegisterTest({ host: "a b;rm", port: 5060, transport: "udp", username: "u", password: "p" })).ok).toBe(false);
  });
});

function mk(pre: object | null, ctx?: object) {
  const calls: { n: string; a: any }[] = [];
  const rpc: any = async (n: string, a: any) => { calls.push({ n, a }); if (n === "worker_claim") return [{ id: "j1", kind: pre ? "call.dial" : "sip.test" }]; if (n === "worker_call_precheck") return pre; if (n === "worker_sip_test_context") return ctx; return null; };
  return { rpc, calls };
}
const dialPre = { action: "dial", call_id: "c1", to: "+5511900000001", from: "+551130000000", line: { id: "l1", host: "h", port: 5060, transport: "udp", username: "u", secret: "s" } };
const engine = (r: CallResult | Error): VoiceEngine => ({ name: "fake", dial: async (_q, ev) => { await ev.ringing("p1"); if (r instanceof Error) throw r; await ev.answered(); return r; } });

describe("gateway de voz", () => {
  it("sip.test: grava resultado da linha (ok e falha)", async () => {
    const t = mk(null, { action: "test", host: "h", port: 5060, transport: "udp", username: "u", secret: "s" });
    await processVoice({ rpc: t.rpc, engine: null, sipTest: async () => ({ ok: true, message: "ok" }) });
    expect(t.calls.find((c) => c.n === "worker_line_check")!.a).toMatchObject({ p_ok: true });
    const f = mk(null, { action: "test", host: "h", port: 5060, transport: "udp", username: "u", secret: "s" });
    await processVoice({ rpc: f.rpc, engine: null, sipTest: async () => ({ ok: false, message: "timeout" }) });
    expect(f.calls.find((c) => c.n === "worker_line_check")!.a).toMatchObject({ p_ok: false, p_message: "timeout" });
  });
  it("sem motor de chamadas: adia a ligação e NÃO consulta nem disca", async () => {
    const t = mk(dialPre); const s = await processVoice({ rpc: t.rpc, engine: null });
    expect(s.deferred).toBe(1); expect(t.calls.map((c) => c.n)).toEqual(["worker_claim", "worker_defer"]);
  });
  it("precheck bloqueia/adia: motor não é chamado", async () => {
    let called = false; const e: VoiceEngine = { name: "x", dial: async () => { called = true; throw new Error("não"); } };
    const b = mk({ action: "block", reason: "contato com restrição de contato" }); await processVoice({ rpc: b.rpc, engine: e });
    const d = mk({ action: "defer", reason: "fora da janela", retry_s: 600 }); await processVoice({ rpc: d.rpc, engine: e });
    expect(called).toBe(false); expect(b.calls.some((c) => c.n === "worker_block")).toBe(true); expect(d.calls.find((c) => c.n === "worker_defer")!.a.p_secs).toBe(600);
  });
  it("ligação atendida: ringing → answered → finish com resultado", async () => {
    const t = mk(dialPre); await processVoice({ rpc: t.rpc, engine: engine({ status: "completed", outcome: "optout", durationS: 42, cause: "normal" }) });
    expect(t.calls.map((c) => c.n)).toEqual(["worker_claim", "worker_call_precheck", "worker_call_update", "worker_call_update", "worker_call_finish"]);
    expect(t.calls[4].a).toMatchObject({ p_status: "completed", p_outcome: "optout", p_duration_s: 42, p_transient: false });
  });
  it("falha do motor vira "failed" definitivo (não rediscar sozinho: pode ter chamado)", async () => {
    const t = mk(dialPre); await processVoice({ rpc: t.rpc, engine: engine(new Error("motor caiu")) });
    expect(t.calls.at(-1)!.a).toMatchObject({ p_status: "failed", p_transient: false });
  });
});
