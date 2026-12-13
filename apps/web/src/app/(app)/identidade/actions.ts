"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/supabase/server";
export async function saveBrand(fd: FormData) {
  const c = await getContext(); if (!c?.orgId) return;
  const b: Record<string, string> = {};
  for (const k of ["nome_assessoria", "nome_curto", "whatsapp_oficial", "parceiro", "dominio"]) { const v = String(fd.get(k) ?? "").trim().slice(0, 120); if (v) b[k] = v; }
  const { error } = await c.sb.rpc("org_set_brand", { org: c.orgId, p_brand: b });
  revalidatePath("/identidade"); redirect(error ? "/identidade?erro=" + encodeURIComponent(error.message.slice(0, 160)) : "/identidade?ok=Identidade salva.");
}
