// Chamadas à UAZAPI por linha. Host sempre {subdomínio validado}.uazapi.com. Endpoints conforme documentação pública da UAZAPI v2;
// NÃO foram exercitados com conta real nesta etapa (ver INTEGRATIONS.md) — falhas devolvem mensagem honesta, sem inventar sucesso.
const SUB = /^[a-z0-9-]{2,40}$/;
export const validSub = (s: string) => SUB.test(s);
type R = { ok: boolean; status: number; body: any; err?: string };

async function call(sub: string, path: string, headers: Record<string, string>, method: "GET" | "POST", json?: unknown, f: typeof fetch = fetch): Promise<R> {
  if (!validSub(sub)) return { ok: false, status: 0, body: null, err: "subdomínio inválido" };
  try {
    const r = await f(`https://${sub}.uazapi.com${path}`, { method, headers: { ...headers, ...(json ? { "Content-Type": "application/json" } : {}) }, body: json ? JSON.stringify(json) : undefined, signal: AbortSignal.timeout(20_000), cache: "no-store" });
    return { ok: r.ok, status: r.status, body: await r.json().catch(() => null) };
  } catch (e: any) { return { ok: false, status: 0, body: null, err: e?.name === "TimeoutError" ? "tempo esgotado" : "falha de rede" }; }
}
const msg = (r: R, what: string) => r.status ? (r.status === 401 || r.status === 403 ? `${what}: credencial recusada (HTTP ${r.status})` : `${what}: resposta inesperada (HTTP ${r.status})`) : `${what}: ${r.err ?? "sem resposta"}`;

export function parseConnected(body: any): boolean {
  const s = body?.instance?.status ?? body?.status;
  if (typeof s === "string") return s.toLowerCase() === "connected";
  if (s && typeof s === "object") return s.connected === true;
  return false;
}
export async function createInstance(sub: string, adminToken: string, name: string, f?: typeof fetch) {
  const r = await call(sub, "/instance/init", { admintoken: adminToken }, "POST", { name }, f);
  const token: string | undefined = r.body?.token ?? r.body?.instance?.token;
  return r.ok && token ? { ok: true as const, token } : { ok: false as const, message: r.ok ? "UAZAPI não devolveu o token da instância" : msg(r, "Criar instância") };
}
export async function lineStatus(sub: string, token: string, f?: typeof fetch) {
  const r = await call(sub, "/instance/status", { token }, "GET", undefined, f);
  if (!r.ok) return { ok: false, message: msg(r, "Status") };
  return parseConnected(r.body) ? { ok: true, message: "Número conectado ao WhatsApp" } : { ok: false, message: "Instância existe, mas o WhatsApp não está conectado (leia o QR Code)" };
}
export async function connectInstance(sub: string, token: string, phone: string | null, f?: typeof fetch) {
  const r = await call(sub, "/instance/connect", { token }, "POST", phone ? { phone: phone.replace(/\D/g, "") } : {}, f);
  if (!r.ok) return { ok: false as const, message: msg(r, "Conectar") };
  const i = r.body?.instance ?? r.body ?? {};
  return { ok: true as const, qr: (i.qrcode ?? r.body?.qrcode ?? null) as string | null, pair: (i.paircode ?? r.body?.paircode ?? null) as string | null };
}
export async function listInstances(sub: string, adminToken: string, f?: typeof fetch) {
  const r = await call(sub, "/instance/all", { admintoken: adminToken }, "GET", undefined, f);
  return r.ok ? { ok: true, message: `${Array.isArray(r.body) ? r.body.length : "?"} instância(s) no servidor` } : { ok: false, message: msg(r, "Servidor") };
}
