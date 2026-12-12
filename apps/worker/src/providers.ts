// Envio real. Cada função devolve um resultado classificado para a política de retry:
//  ok        -> concluído
//  transient -> seguro tentar de novo (nada foi processado, ou o provedor é idempotente)
//  permanent -> falha definitiva (erro do pedido/credencial)
//  uncertain -> pode ter sido enviado; NÃO repetir automaticamente (evita mensagem duplicada), exige revisão humana
import type { Fetch } from "./rpc";
export type SendResult = { kind: "ok"; providerId?: string } | { kind: "transient" | "permanent" | "uncertain"; error: string };

export async function sendEmail(f: Fetch, p: { secret: string; from: string; to: string; subject: string; body: string; idem: string }): Promise<SendResult> {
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

export async function sendWhatsapp(f: Fetch, p: { secret: string; subdomain: string; to: string; body: string }): Promise<SendResult> {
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
