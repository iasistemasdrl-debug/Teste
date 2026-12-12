"use server";
import { revalidatePath } from "next/cache";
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
