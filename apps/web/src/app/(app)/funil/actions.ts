"use server";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";

export async function moveContact(id: string, stage: string): Promise<{ error?: string }> {
  const p = z.object({ id: z.string().uuid(), stage: z.string().max(60) }).safeParse({ id, stage });
  if (!p.success) return { error: "dados inválidos" };
  const ctx = await getContext();
  if (!ctx) return { error: "não autenticado" };
  const { error } = await ctx.sb.rpc("move_contact_stage", { p_contact: p.data.id, p_to: p.data.stage });
  return error ? { error: "Não foi possível mover (permissão ou etapa inválida)." } : {};
}
