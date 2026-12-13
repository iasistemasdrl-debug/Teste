"use server";
import { randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";

const ROLES = ["master_admin", "admin", "supervisor", "operator", "lawyer", "finance", "viewer"] as const;
const uuid = z.string().uuid();
export type CreateState = { message?: string; ok?: boolean; password?: string; email?: string };

// Senha provisória gerada no servidor e mostrada UMA vez para quem cadastra; nunca vai para log nem URL.
export async function createPerson(_: CreateState, fd: FormData): Promise<CreateState> {
  const c = await getContext(); if (!c?.orgId) return { message: "Sessão expirada." };
  const p = z.object({ name: z.string().trim().min(2).max(80), email: z.string().trim().email().max(120), role: z.enum(ROLES), area: z.string().trim().max(80).optional() }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { message: "Confira nome, e-mail e perfil." };
  const password = randomBytes(12).toString("base64url");
  const { error } = await c.sb.rpc("team_create_user", { org: c.orgId, p_email: p.data.email, p_name: p.data.name, p_role: p.data.role, p_area: p.data.area ?? "", p_password: password });
  if (error) return { message: error.message.slice(0, 160) };
  revalidatePath("/equipe");
  return { ok: true, password, email: p.data.email.toLowerCase(), message: "Pessoa criada. Copie a senha provisória agora: ela não será mostrada de novo. Peça para trocar em Minha conta." };
}
export async function savePerson(user: string, fd: FormData) {
  const c = await getContext(); if (!c?.orgId) return;
  const p = z.object({ name: z.string().trim().min(2).max(80), role: z.enum(ROLES), area: z.string().trim().max(80).optional(), resp: z.string().trim().max(200).optional(), calendar: z.string().trim().max(120).optional() }).safeParse(Object.fromEntries(fd));
  if (!p.success) redirect("/equipe?erro=" + encodeURIComponent("Dados inválidos."));
  const { error } = await c.sb.rpc("team_update", { org: c.orgId, p_user: uuid.parse(user), p_name: p.data.name, p_role: p.data.role, p_area: p.data.area ?? "", p_resp: p.data.resp ?? "", p_calendar: p.data.calendar ?? "", p_active: fd.get("active") === "on" });
  revalidatePath("/equipe"); redirect(error ? "/equipe?erro=" + encodeURIComponent(error.message.slice(0, 160)) : "/equipe?ok=Salvo.");
}
export async function sendReset(email: string) {
  const c = await getContext(); if (!c?.orgId) return;
  const e = z.string().email().parse(email);
  const h = await headers(); const host = h.get("x-forwarded-host") ?? h.get("host"); const proto = h.get("x-forwarded-proto") ?? "https";
  await c.sb.auth.resetPasswordForEmail(e, { redirectTo: `${proto}://${host}/auth/callback?next=/conta` });
  redirect("/equipe?ok=" + encodeURIComponent("Se o e-mail existir, o link para definir a senha foi enviado."));
}
