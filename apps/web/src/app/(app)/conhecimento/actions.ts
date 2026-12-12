"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";

const CATS = ["roteiro", "faq", "politica", "objecao", "juridico_aprovado", "outro"] as const;
const uuid = z.string().uuid();
const back = (q: string): never => redirect(`/conhecimento?${q}`);

export async function saveDoc(fd: FormData) {
  const c = await getContext(); if (!c?.orgId) return;
  const id = fd.get("id") ? uuid.parse(fd.get("id")) : null;
  const cat = z.enum(CATS).safeParse(fd.get("category")); if (!cat.success) return back("erro=Categoria inválida.");
  const { data, error } = await c.sb.rpc("kb_save_document", { org: c.orgId, p_id: id, p_title: String(fd.get("title") ?? ""), p_category: cat.data, p_content: String(fd.get("content") ?? ""), p_use_in_lara: fd.get("use_in_lara") === "on" });
  revalidatePath("/conhecimento");
  return back(error ? `erro=${encodeURIComponent(error.message.slice(0, 200))}` : `ok=${encodeURIComponent("Salvo como rascunho. Publique para valer.")}&d=${data}`);
}

export async function setStatus(id: string, status: "published" | "archived" | "draft") {
  const c = await getContext(); if (!c?.orgId) return;
  const { error } = await c.sb.rpc("kb_set_status", { org: c.orgId, p_id: uuid.parse(id), p_status: status });
  revalidatePath("/conhecimento");
  return back(error ? `erro=${encodeURIComponent(error.message.slice(0, 200))}` : `ok=${encodeURIComponent(status === "published" ? "Publicado." : status === "archived" ? "Arquivado." : "Voltou para rascunho.")}`);
}
