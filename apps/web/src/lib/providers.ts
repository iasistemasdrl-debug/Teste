// Catálogo de integrações e testes REAIS de conexão. Hosts fixos (sem URL livre do usuário) para evitar SSRF.
// O resultado devolve só status/contagens, nunca o segredo nem o corpo bruto da resposta.
export type Field = { key: string; label: string; secret?: boolean; placeholder?: string };
export type TestResult = { ok: boolean; message: string };
export type Provider = { id: string; name: string; purpose: string; link: string; fields: Field[]; test: ((secret: string, s: Record<string, string>) => Promise<TestResult>) | null; note?: string };

async function get(url: string, headers: Record<string, string> = {}) {
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(10_000), cache: "no-store" });
    const body = r.ok ? await r.json().catch(() => null) : null;
    return { status: r.status, ok: r.ok, body };
  } catch (e: any) {
    return { status: 0, ok: false, body: null, err: e?.name === "TimeoutError" ? "tempo esgotado" : "falha de rede" };
  }
}
const fail = (r: { status: number; err?: string }): TestResult => ({ ok: false, message: r.status ? (r.status === 401 || r.status === 403 ? `Credencial recusada (HTTP ${r.status})` : `Resposta inesperada (HTTP ${r.status})`) : (r.err ?? "sem resposta") });

export const PROVIDERS: Provider[] = [
  { id: "anthropic", name: "Anthropic (Claude)", purpose: "IA principal de atendimento", link: "https://console.anthropic.com/settings/keys", fields: [{ key: "key", label: "Chave de API", secret: true }],
    test: async (k) => { const r = await get("https://api.anthropic.com/v1/models", { "x-api-key": k, "anthropic-version": "2023-06-01" }); if (!r.ok) return fail(r);
      const ids: string[] = (r.body?.data ?? []).map((m: any) => m.id); const haiku = ids.filter((i) => /haiku/i.test(i));
      return { ok: true, message: `${ids.length} modelos disponíveis. Haiku: ${haiku.join(", ") || "nenhum listado"}` }; } },
  { id: "openai", name: "OpenAI", purpose: "Contingência de IA", link: "https://platform.openai.com/api-keys", fields: [{ key: "key", label: "Chave de API", secret: true }],
    test: async (k) => { const r = await get("https://api.openai.com/v1/models", { Authorization: `Bearer ${k}` }); return r.ok ? { ok: true, message: `${(r.body?.data ?? []).length} modelos disponíveis` } : fail(r); } },
  { id: "cartesia", name: "Cartesia", purpose: "Voz (síntese)", link: "https://play.cartesia.ai/keys", fields: [{ key: "key", label: "Chave de API", secret: true }],
    test: async (k) => { const r = await get("https://api.cartesia.ai/voices?limit=1", { "X-API-Key": k, "Cartesia-Version": "2025-04-16" }); return r.ok ? { ok: true, message: "Chave válida" } : fail(r); } },
  { id: "resend", name: "Resend", purpose: "E-mail transacional", link: "https://resend.com/api-keys", fields: [{ key: "from", label: "Remetente (ex.: Lara <lara@seudominio.com.br>)", placeholder: "Lara <lara@seudominio.com.br>" }, { key: "key", label: "Chave de API", secret: true }],
    test: async (k) => { const r = await get("https://api.resend.com/domains", { Authorization: `Bearer ${k}` }); if (!r.ok) return fail(r);
      const d: any[] = r.body?.data ?? []; return { ok: true, message: `${d.length} domínio(s); verificados: ${d.filter((x) => x.status === "verified").length}` }; } },
  { id: "instantly", name: "Instantly", purpose: "Prospecção por e-mail", link: "https://app.instantly.ai/app/settings/integrations", fields: [{ key: "key", label: "Chave de API (V2)", secret: true }],
    test: async (k) => { const r = await get("https://api.instantly.ai/api/v2/accounts?limit=1", { Authorization: `Bearer ${k}` }); return r.ok ? { ok: true, message: "Chave válida" } : fail(r); } },
  { id: "smartlead", name: "Smartlead", purpose: "Prospecção por e-mail (alternativa ao Instantly)", link: "https://app.smartlead.ai/app/settings", fields: [{ key: "key", label: "Chave de API", secret: true }],
    test: async (k) => { const r = await get(`https://server.smartlead.ai/api/v1/campaigns/?api_key=${encodeURIComponent(k)}`); return r.ok ? { ok: true, message: "Chave válida" } : fail(r); } },
  { id: "millionverifier", name: "MillionVerifier", purpose: "Validação de e-mails", link: "https://app.millionverifier.com/api", fields: [{ key: "key", label: "Chave de API", secret: true }],
    test: async (k) => { const r = await get(`https://api.millionverifier.com/api/v3/credits?api_key=${encodeURIComponent(k)}`); return r.ok && r.body && !r.body.error ? { ok: true, message: `Créditos: ${r.body.credits ?? "n/d"}` } : r.ok ? { ok: false, message: "Chave recusada" } : fail(r); } },
  { id: "uazapi", name: "UAZAPI (servidor)", purpose: "WhatsApp: conta do servidor; cada número é cadastrado em Números e SIP", link: "https://docs.uazapi.com", fields: [{ key: "subdomain", label: "Subdomínio do servidor (ex.: minhaempresa)", placeholder: "minhaempresa" }, { key: "key", label: "Admin token do servidor (cria instâncias por número)", secret: true }],
    test: async (k, s) => { const sub = (s.subdomain ?? "").trim().toLowerCase(); if (!/^[a-z0-9-]{2,40}$/.test(sub)) return { ok: false, message: "Subdomínio inválido" };
      const r = await get(`https://${sub}.uazapi.com/instance/all`, { admintoken: k }); return r.ok ? { ok: true, message: `Servidor respondeu: ${Array.isArray(r.body) ? r.body.length : "?"} instância(s)` } : fail(r); } },
  { id: "sip", name: "Telefonia SIP (DirectCall/Vozio)", purpose: "Chamadas de voz", link: "https://directcall.com.br", fields: [{ key: "host", label: "Servidor SIP" }, { key: "user", label: "Usuário SIP" }, { key: "key", label: "Senha SIP", secret: true }], test: null,
    note: "Sem API pública de teste: o registro SIP é validado pelo worker de telefonia (ainda não implementado). Status permanece não testado." },
];
export const providerById = (id: string) => PROVIDERS.find((p) => p.id === id);
