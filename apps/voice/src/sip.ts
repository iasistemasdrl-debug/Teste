import dgram from "node:dgram";
import { createHash, randomBytes } from "node:crypto";

// Teste de REGISTRO SIP (RFC 3261 + autenticação Digest MD5 da RFC 2617) sobre UDP.
// Registra por poucos segundos e remove o registro em seguida. Não coloca nem recebe chamadas.
export type SipCfg = { host: string; port: number; transport: string; username: string; password: string; timeoutMs?: number };
export type SipResult = { ok: boolean; message: string };

const md5 = (s: string) => createHash("md5").update(s).digest("hex");
const rnd = (n = 8) => randomBytes(n).toString("hex");

export function parseDigest(h: string): Record<string, string> {
  const o: Record<string, string> = {};
  for (const m of h.replace(/^\s*Digest\s+/i, "").matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]+))/g)) o[m[1].toLowerCase()] = m[2] ?? m[3];
  return o;
}
export function digestResponse(d: { user: string; pass: string; realm: string; nonce: string; uri: string; method: string; qop?: string; nc?: string; cnonce?: string }) {
  const ha1 = md5(`${d.user}:${d.realm}:${d.pass}`), ha2 = md5(`${d.method}:${d.uri}`);
  return d.qop ? md5(`${ha1}:${d.nonce}:${d.nc}:${d.cnonce}:${d.qop}:${ha2}`) : md5(`${ha1}:${d.nonce}:${ha2}`);
}
const header = (msg: string, name: string) => msg.split("\r\n").find((l) => l.toLowerCase().startsWith(name.toLowerCase() + ":"))?.slice(name.length + 1).trim();
const status = (msg: string) => { const m = msg.match(/^SIP\/2\.0 (\d{3}) ?(.*)/); return m ? { code: Number(m[1]), reason: m[2] } : null; };

export async function sipRegisterTest(cfg: SipCfg): Promise<SipResult> {
  if (!/^[a-zA-Z0-9.-]{3,120}$/.test(cfg.host) || !(cfg.port > 0 && cfg.port < 65536)) return { ok: false, message: "servidor ou porta SIP inválidos" };
  if (cfg.transport.toLowerCase() !== "udp") return { ok: false, message: `transporte ${cfg.transport.toUpperCase()} ainda não é suportado pelo teste (somente UDP)` };
  if (!cfg.username || !cfg.password) return { ok: false, message: "usuário ou senha SIP ausentes" };
  const timeoutMs = cfg.timeoutMs ?? 8000;
  const sock = dgram.createSocket("udp4");
  const uri = `sip:${cfg.host}`, callId = `${rnd(10)}@lara-gateway`, tag = rnd(5);
  try {
    await new Promise<void>((res, rej) => { sock.once("error", rej); sock.connect(cfg.port, cfg.host, () => res()); });
    const local = sock.address(); const contact = `<sip:${cfg.username}@${local.address}:${local.port}>`;
    const build = (cseq: number, expires: number, auth?: string, authHeader = "Authorization") =>
      [`REGISTER ${uri} SIP/2.0`, `Via: SIP/2.0/UDP ${local.address}:${local.port};branch=z9hG4bK${rnd(6)};rport`, "Max-Forwards: 70",
        `From: <sip:${cfg.username}@${cfg.host}>;tag=${tag}`, `To: <sip:${cfg.username}@${cfg.host}>`, `Call-ID: ${callId}`, `CSeq: ${cseq} REGISTER`,
        `Contact: ${contact}`, `Expires: ${expires}`, "User-Agent: ProjetoLara-Gateway", ...(auth ? [`${authHeader}: ${auth}`] : []), "Content-Length: 0", "", ""].join("\r\n");
    const wait = (cseq: number) => new Promise<string>((res, rej) => {
      const t = setTimeout(() => { sock.off("message", on); rej(new Error("timeout")); }, timeoutMs);
      const on = (b: Buffer) => { const m = b.toString("utf8"); const st = status(m); if (!st || st.code < 200 || !new RegExp(`^CSeq:\\s*${cseq} REGISTER`, "mi").test(m)) return; clearTimeout(t); sock.off("message", on); res(m); };
      sock.on("message", on);
    });
    const send = (s: string) => new Promise<void>((res, rej) => sock.send(s, (e) => (e ? rej(e) : res())));

    await send(build(1, 60)); let resp = await wait(1); let st = status(resp)!;
    if (st.code === 200) return { ok: true, message: "registrado (servidor não exigiu autenticação)" };
    if (st.code !== 401 && st.code !== 407) return { ok: false, message: `servidor respondeu ${st.code} ${st.reason}`.slice(0, 120) };
    const proxy = st.code === 407;
    const ch = parseDigest(header(resp, proxy ? "Proxy-Authenticate" : "WWW-Authenticate") ?? "");
    if (!ch.nonce || !ch.realm) return { ok: false, message: "desafio de autenticação inválido" };
    if (ch.algorithm && ch.algorithm.toUpperCase() !== "MD5") return { ok: false, message: `algoritmo ${ch.algorithm} não suportado (somente MD5)` };
    const qop = ch.qop?.split(",").map((s) => s.trim()).includes("auth") ? "auth" : undefined; const cnonce = rnd(8);
    const authFor = (nc: string) => {
      const r = digestResponse({ user: cfg.username, pass: cfg.password, realm: ch.realm, nonce: ch.nonce, uri, method: "REGISTER", qop, nc, cnonce });
      return `Digest username="${cfg.username}", realm="${ch.realm}", nonce="${ch.nonce}", uri="${uri}", response="${r}", algorithm=MD5${qop ? `, qop=auth, nc=${nc}, cnonce="${cnonce}"` : ""}${ch.opaque ? `, opaque="${ch.opaque}"` : ""}`;
    };
    await send(build(2, 60, authFor("00000001"), proxy ? "Proxy-Authorization" : "Authorization")); resp = await wait(2); st = status(resp)!;
    if (st.code === 200) {
      try { await send(build(3, 0, authFor("00000002"), proxy ? "Proxy-Authorization" : "Authorization")); } catch { /* melhor esforço: o registro expira sozinho em 60 s */ }
      return { ok: true, message: "registro SIP aceito pelo servidor" };
    }
    if (st.code === 401 || st.code === 407 || st.code === 403) return { ok: false, message: `credenciais recusadas pelo servidor (${st.code})` };
    return { ok: false, message: `servidor respondeu ${st.code} ${st.reason}`.slice(0, 120) };
  } catch (e) {
    const m = e instanceof Error ? e.message : "erro";
    return { ok: false, message: m === "timeout" ? "sem resposta do servidor SIP (timeout): host, porta ou firewall" : "falha de rede ao falar com o servidor SIP" };
  } finally { try { sock.close(); } catch { /* já fechado */ } }
}
