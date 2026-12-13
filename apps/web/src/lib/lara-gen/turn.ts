// GERADO por scripts/sync-lara.mjs a partir de apps/worker/src/lara/turn.ts — não edite aqui.
import { CANNED, checkReply, preGuard, SAFE_HANDOFF, type PreAction, type Violation } from "./guard";
import type { AIProvider, Msg } from "./provider";

export type TurnResult = { reply: string; action: "none" | "handoff" | "optout" | "deceased"; via: "guard" | "model" | "fallback"; violations: Violation[]; inTok: number; outTok: number; ms: number; error?: string; blocked?: string; retried?: boolean };

// A API exige começar por "user" e alternar papéis: junta mensagens consecutivas do mesmo papel e ancora o início.
export function normalizeHistory(history: Msg[], inbound: string): Msg[] {
  const out: Msg[] = [];
  for (const m of [...history, { role: "user" as const, content: inbound }]) {
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += "\n" + m.content; else out.push({ ...m });
  }
  if (out[0]?.role === "assistant") out.unshift({ role: "user", content: "(início da conversa)" });
  return out;
}

export function parseModelJson(text: string): { reply: string; action: "none" | "handoff" } | null {
  const m = text.match(/\{[\s\S]*\}/); if (!m) return null;
  try {
    const o = JSON.parse(m[0]) as { reply?: unknown; action?: unknown };
    if (typeof o.reply !== "string" || !o.reply.trim()) return null;
    return { reply: o.reply.trim().slice(0, 1500), action: o.action === "handoff" ? "handoff" : "none" };
  } catch { return null; }
}

const RULE_TEXT: Record<Violation, string> = { promessa: "não prometa nem garanta valores, prazos ou resultados", opiniao_juridica: "não opine sobre o mérito jurídico do processo", coleta_excessiva: "não peça senha, cartão, dados bancários, CPF ou documentos", finge_ser_humano: "não diga que é pessoa; você é a assistente virtual", sem_identificacao: "identifique-se como assistente virtual da Reis Lobo" };

// Um turno da Lara: 1) guardrails de entrada (sem IA)  2) modelo  3) guardrails de saída; qualquer falha vira encaminhamento humano.
export async function laraTurn(ai: AIProvider, system: string, history: Msg[], inbound: string): Promise<TurnResult> {
  const pre: PreAction = preGuard(inbound);
  if (pre) return { reply: CANNED[pre], action: pre, via: "guard", violations: [], inTok: 0, outTok: 0, ms: 0 };
  try {
    const msgs = normalizeHistory(history, inbound);
    let c = await ai.complete({ system, messages: msgs });
    let inTok = c.inTok, outTok = c.outTok, ms = c.ms;
    let p = parseModelJson(c.text);
    let v = p ? checkReply(p.reply) : [];
    let blocked: string | undefined = p && v.length ? p.reply : undefined;
    let retried = false;
    if (!p || v.length) {
      // Uma única segunda chance: o modelo reescreve respeitando a regra apontada (evita cair no encaminhamento robótico sem necessidade).
      retried = true;
      const why = !p ? "A resposta anterior não veio no formato JSON pedido." : `A resposta anterior foi recusada pelas regras de segurança (${v.map((x) => RULE_TEXT[x]).join("; ")}).`;
      c = await ai.complete({ system: `${system}\n\nCORREÇÃO: ${why} Reescreva a resposta ao contato cumprindo as regras, de forma natural e acolhedora, no mesmo formato JSON.`, messages: msgs });
      inTok += c.inTok; outTok += c.outTok; ms += c.ms;
      p = parseModelJson(c.text); v = p ? checkReply(p.reply) : [];
      if (p && v.length) blocked = p.reply;
    }
    if (!p) return { reply: SAFE_HANDOFF, action: "handoff", via: "fallback", violations: [], inTok, outTok, ms, error: "resposta fora do formato", retried };
    if (v.length) return { reply: SAFE_HANDOFF, action: "handoff", via: "fallback", violations: v, inTok, outTok, ms, error: "resposta bloqueada pelos guardrails", blocked, retried };
    return { reply: p.reply, action: p.action, via: "model", violations: [], inTok, outTok, ms, retried: retried || undefined };
  } catch (e) {
    return { reply: SAFE_HANDOFF, action: "handoff", via: "fallback", violations: [], inTok: 0, outTok: 0, ms: 0, error: e instanceof Error ? e.message : "falha da IA" };
  }
}
