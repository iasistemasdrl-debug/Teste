// Normalização de webhooks de entrada. Formatos do Resend seguem a documentação pública; os da UAZAPI são lidos de forma tolerante
// (variações de nomes) e NÃO foram validados com tráfego real (ver INTEGRATIONS.md).
import { createHash } from "node:crypto";
import { normalizePhoneBR } from "./normalize";
import { idHash } from "./hash";

export type NormEvent = { kind: string; event_id: string; provider_message_id?: string; to?: string; email_hash?: string; status?: string; phone?: string; phone_hash?: string; text?: string; optout?: boolean };
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 40);
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

// Conservador: na dúvida, trata como pedido de não contato (erra para o lado da proteção do titular).
export function isOptOut(text: string): boolean {
  const t = fold(text).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return false;
  if (t.length <= 40 && /\b(parar|pare|sair|cancelar|descadastrar|remover|stop)\b/.test(t)) return true;
  return /\bnao (quero|desejo) (mais )?(receber|contato|mensagem|mensagens|ligacao|ligacoes)\b/.test(t) || /\bnao (me )?(envie|mande|ligue|procure|chame|incomode)\b/.test(t) || /\bpare de (me )?(enviar|mandar|ligar|chamar)\b/.test(t) || /\b(tirar|remover|excluir) (meu|meus) (numero|contato|dados|cadastro)\b/.test(t);
}

export function parseResend(body: any, svixId?: string | null): NormEvent | null {
  const type = String(body?.type ?? ""); const d = body?.data ?? {};
  const map: Record<string, string> = { "email.delivered": "email.delivered", "email.bounced": "email.bounced", "email.complained": "email.complained" };
  const kind = map[type]; if (!kind) return null;
  const to = Array.isArray(d.to) ? String(d.to[0] ?? "") : String(d.to ?? "");
  const emailId = String(d.email_id ?? "");
  const e: NormEvent = { kind, event_id: svixId ? `resend:${svixId}` : `resend:${sha(`${type}:${emailId}:${to}`)}`, provider_message_id: emailId, to: to.toLowerCase().slice(0, 200) };
  if (kind === "email.complained" && to) e.email_hash = idHash("email", to.toLowerCase());
  return e;
}

const deep = (o: any, keys: string[]): any => { for (const k of keys) { const v = o?.[k]; if (v !== undefined && v !== null && v !== "") return v; } return undefined; };

export function parseUazapi(body: any): NormEvent | null {
  const type = String(deep(body, ["EventType", "event", "type"]) ?? "").toLowerCase();
  const m = deep(body, ["message", "data"]) ?? body;
  if (type.includes("messages_update") || type.includes("message_update") || type.includes("status")) {
    const ids = deep(body?.event ?? m, ["MessageIDs", "messageids", "ids"]); const id = Array.isArray(ids) ? String(ids[0] ?? "") : String(deep(m, ["id", "messageid", "messageId"]) ?? "");
    const st = fold(String(deep(body?.event ?? m, ["Type", "status", "state"]) ?? ""));
    if (!id) return null;
    const status = /fail|error|erro/.test(st) ? "failed" : /deliver|read|entreg|lida|received/.test(st) ? "delivered" : "";
    return status ? { kind: "wa.status", event_id: `uazapi:${id}:${status}`, provider_message_id: id, status } : null;
  }
  if (type === "messages" || type.includes("message")) {
    if (deep(m, ["fromMe", "from_me", "wasSentByApi"]) === true) return null;     // eco das nossas mensagens
    const id = String(deep(m, ["messageid", "id", "messageId"]) ?? ""); const text = String(deep(m, ["text", "content", "body"]) ?? "");
    const raw = String(deep(m, ["sender_pn", "sender", "chatid", "from"]) ?? "").split("@")[0].replace(/\D/g, "");
    const phone = raw ? normalizePhoneBR(raw) : null;
    if (!id || !phone || !(phone as any).e164) { return null; }
    const e164 = (phone as any).e164 as string;
    return { kind: "wa.inbound", event_id: `uazapi:${id}`, provider_message_id: id, phone: e164, phone_hash: idHash("phone", e164), text: text.slice(0, 4000), optout: isOptOut(text) };
  }
  return null;
}
