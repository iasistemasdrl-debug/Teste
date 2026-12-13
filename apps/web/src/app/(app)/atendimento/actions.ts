"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";

const uuid = z.string().uuid();
const go = (erro?: string, ok?: string) => redirect(`/atendimento${erro ? `?erro=${encodeURIComponent(erro.slice(0, 160))}` : ok ? `?ok=${encodeURIComponent(ok)}` : ""}`);

export async function setAvailable(user: string, available: boolean) {
  const c = await getContext(); if (!c?.orgId) return;
  const { data, error } = await c.sb.rpc("attendant_set_available", { org: c.orgId, p_user: uuid.parse(user), p_available: available });
  revalidatePath("/atendimento");
  go(error?.message, available ? `Disponível.${data ? ` ${data} conversa(s) em espera foram distribuídas.` : ""}` : "Em pausa: você não recebe novos credores.");
}
export async function enroll(user: string, enrolled: boolean) {
  const c = await getContext(); if (!c?.orgId) return;
  const { error } = await c.sb.rpc("attendant_enroll", { org: c.orgId, p_user: uuid.parse(user), p_enrolled: enrolled });
  revalidatePath("/atendimento"); go(error?.message, enrolled ? "Atendente incluída na fila da vez." : "Atendente removida da fila.");
}
export async function distributeWaiting() {
  const c = await getContext(); if (!c?.orgId) return;
  const { data, error } = await c.sb.rpc("distribute_waiting", { org: c.orgId });
  revalidatePath("/atendimento"); go(error?.message, `${data ?? 0} conversa(s) distribuída(s).`);
}
