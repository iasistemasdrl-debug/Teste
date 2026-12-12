"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";

export type KeyState = { key?: string; message?: string };
export async function createKey(_: KeyState, fd: FormData): Promise<KeyState> {
  const c = await getContext();
  if (!c?.orgId || !["master_admin", "admin"].includes(c.role ?? "")) return { message: "Não autorizado." };
  const { data, error } = await c.sb.rpc("create_worker_key", { org: c.orgId, p_label: String(fd.get("label") ?? "worker").slice(0, 60) });
  revalidatePath("/fila");
  return error ? { message: error.message } : { key: String(data), message: "Copie agora: esta chave não será mostrada de novo." };
}
export async function revokeKey(id: string) {
  const c = await getContext(); if (!c) return;
  await c.sb.rpc("revoke_worker_key", { p_id: z.string().uuid().parse(id) }); revalidatePath("/fila");
}

export type WhState = { url?: string; message?: string };
export async function createWebhook(_: WhState, fd: FormData): Promise<WhState> {
  const c = await getContext();
  const provider = z.enum(["resend", "uazapi"]).safeParse(fd.get("provider"));
  if (!c?.orgId || !provider.success || !["master_admin", "admin"].includes(c.role ?? "")) return { message: "Não autorizado." };
  const { data, error } = await c.sb.rpc("create_webhook_token", { org: c.orgId, p_provider: provider.data });
  if (error) return { message: error.message };
  const h = await headers(); const host = h.get("x-forwarded-host") ?? h.get("host");
  revalidatePath("/fila");
  return { url: `https://${host}/api/webhooks/${provider.data}?org=${c.orgId}&t=${data}`, message: "Cadastre esta URL no provedor agora: ela não será mostrada de novo." };
}
export async function revokeWebhook(id: string) {
  const c = await getContext(); if (!c) return;
  await c.sb.rpc("revoke_webhook_token", { p_id: z.string().uuid().parse(id) }); revalidatePath("/fila");
}
