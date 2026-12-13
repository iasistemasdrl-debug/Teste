"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getContext } from "@/lib/supabase/server";
import { anthropicProvider } from "@/lib/lara-gen/provider";
import { BRIEF_SYSTEM, dossierText, parseBrief } from "@/lib/lead-brief";

export type BriefResult = { ok?: boolean; error?: string; fresh?: boolean };
export async function generateBrief(conv: string): Promise<BriefResult> {
  const id = z.string().uuid().safeParse(conv); if (!id.success) return { error: "Conversa inválida." };
  const c = await getContext(); if (!c?.orgId) return { error: "Sessão expirada." };
  const { data, error } = await c.sb.rpc("brief_context", { p_conv: id.data });
  if (error) return { error: error.message };
  const ctx = data as { error?: string; fresh?: boolean; dossier?: any; secret?: string; model?: string; count?: number };
  if (ctx.fresh) return { ok: true, fresh: true };
  if (ctx.error) return { error: ctx.error };
  try {
    const ai = anthropicProvider(String(ctx.secret), String(ctx.model));
    const r = await ai.complete({ system: BRIEF_SYSTEM, messages: [{ role: "user", content: `<<<DOSSIE\n${dossierText(ctx.dossier)}\nDOSSIE>>>` }], maxTokens: 700 });
    const b = parseBrief(r.text);
    if (!b) return { error: "A Lara não conseguiu montar o resumo agora. Tente de novo." };
    const { error: e2 } = await c.sb.rpc("brief_save", { p_conv: id.data, p_summary: b.summary, p_suggestion: b.suggestion, p_flags: b.flags, p_model: String(ctx.model), p_based_on: ctx.count ?? 0 });
    if (e2) return { error: e2.message };
    revalidatePath("/conversas"); return { ok: true };
  } catch { return { error: "A IA não respondeu agora (chave inválida, limite ou indisponibilidade)." }; }
}
