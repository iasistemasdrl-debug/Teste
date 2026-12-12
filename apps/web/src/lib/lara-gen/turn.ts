// GERADO por scripts/sync-lara.mjs a partir de apps/worker/src/lara/turn.ts — não edite aqui.
import { CANNED, checkReply, preGuard, SAFE_HANDOFF, type PreAction, type Violation } from "./guard";
import type { AIProvider, Msg } from "./provider";

export type TurnResult = { reply: string; action: "none" | "handoff" | "optout" | "deceased"; via: "guard" | "model" | "fallback"; violations: Violation[]; inTok: number; outTok: number; ms: number; error?: string };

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

// Um turno da Lara: 1) guardrails de entrada (sem IA)  2) modelo  3) guardrails de saída; qualquer falha vira encaminhamento humano.
export async function laraTurn(ai: AIProvider, system: string, history: Msg[], inbound: string): Promise<TurnResult> {
  const pre: PreAction = preGuard(inbound);
  if (pre) return { reply: CANNED[pre], action: pre, via: "guard", violations: [], inTok: 0, outTok: 0, ms: 0 };
  try {
    const c = await ai.complete({ system, messages: normalizeHistory(history, inbound) });
    const p = parseModelJson(c.text);
    if (!p) return { reply: SAFE_HANDOFF, action: "handoff", via: "fallback", violations: [], inTok: c.inTok, outTok: c.outTok, ms: c.ms, error: "resposta fora do formato" };
    const v = checkReply(p.reply);
    if (v.length) return { reply: SAFE_HANDOFF, action: "handoff", via: "fallback", violations: v, inTok: c.inTok, outTok: c.outTok, ms: c.ms, error: "resposta bloqueada pelos guardrails" };
    return { reply: p.reply, action: p.action, via: "model", violations: [], inTok: c.inTok, outTok: c.outTok, ms: c.ms };
  } catch (e) {
    return { reply: SAFE_HANDOFF, action: "handoff", via: "fallback", violations: [], inTok: 0, outTok: 0, ms: 0, error: e instanceof Error ? e.message : "falha da IA" };
  }
}
