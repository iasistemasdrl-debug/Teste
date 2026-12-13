"use server";
import { getContext } from "@/lib/supabase/server";
import { anthropicProvider } from "@/lib/lara-gen/provider";
import { checkReply } from "@/lib/lara-gen/guard";
import { ASK_SYSTEM, COACH_SYSTEM, formatSources, type KbSource } from "@/lib/lara-gen/prompt";

export type AskState = { answer?: string; sources?: { n: number; title: string }[]; error?: string; q?: string; mode?: string; warn?: string };

export async function ask(_prev: AskState, fd: FormData): Promise<AskState> {
  const mode = fd.get("mode") === "abordagem" ? "abordagem" : "base";
  const q = String(fd.get("q") ?? "").trim().slice(0, mode === "abordagem" ? 1200 : 500);
  if (q.length < 5) return { error: "Escreva uma pergunta um pouco mais completa.", q };
  const c = await getContext(); if (!c?.orgId) return { error: "Sem organização.", q };
  const { data, error } = await c.sb.rpc("kb_ask_context", { org: c.orgId, q });
  if (error) return { error: error.message, q };
  const ctx = data as { error?: string; sources?: (KbSource)[]; secret?: string; model?: string };
  if (ctx.error) return { error: ctx.error, q };
  const sources = ctx.sources ?? [];
  const ids = sources.map((s) => s.id);
  if (!sources.length && mode === "base") { await c.sb.rpc("kb_log_ask", { org: c.orgId, q, p_sources: [], p_answered: false, p_in: 0, p_out: 0 }); return { answer: "Não encontrei isso na base de conhecimento. Fale com o responsável ou peça para cadastrarem o conteúdo.", sources: [], q }; }
  try {
    const ai = anthropicProvider(String(ctx.secret), String(ctx.model));
    const r = await ai.complete({ system: mode === "abordagem" ? COACH_SYSTEM : ASK_SYSTEM, messages: [{ role: "user", content: `${sources.length ? `<<<FONTES\n${formatSources(sources)}\nFONTES>>>\n\n` : ""}${mode === "abordagem" ? "Pedido da atendente" : "Pergunta"}: ${q}` }], maxTokens: mode === "abordagem" ? 1500 : 600 });
    const text = r.text.trim();
    const v = mode === "abordagem" ? checkReply(text.replace(/\*\*/g, "")).filter((x) => x !== "sem_identificacao") : [];
    await c.sb.rpc("kb_log_ask", { org: c.orgId, q, p_sources: ids, p_answered: true, p_in: r.inTok, p_out: r.outTok });
    return { answer: text, sources: sources.map((s, i) => ({ n: i + 1, title: s.title })), q, mode, warn: v.length ? `Atenção: o texto sugerido tocou em regras da Lara (${v.join(", ")}). Revise antes de usar com o credor.` : undefined };
  } catch { return { error: "A IA não respondeu agora (chave inválida, limite ou indisponibilidade). Tente novamente.", q }; }
}
