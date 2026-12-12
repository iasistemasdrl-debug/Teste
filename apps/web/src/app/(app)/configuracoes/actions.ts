"use server";
import { revalidatePath } from "next/cache";
import { getContext } from "@/lib/supabase/server";
import { providerById } from "@/lib/providers";

async function ctxAdmin() {
  const c = await getContext();
  if (!c?.orgId || !["master_admin", "admin"].includes(c.role ?? "")) return null;
  return c as typeof c & { orgId: string };
}

export async function saveIntegration(id: string, fd: FormData) {
  const p = providerById(id), c = await ctxAdmin();
  if (!p || !c) return;
  const settings: Record<string, string> = {}; let secret = "";
  for (const f of p.fields) { const v = String(fd.get(f.key) ?? "").trim().slice(0, 500); if (f.secret) secret = v; else settings[f.key] = v; }
  await c.sb.rpc("save_integration", { org: c.orgId, p_provider: id, p_settings: settings, p_secret: secret || null });
  revalidatePath("/configuracoes");
}

export async function testIntegration(id: string) {
  const p = providerById(id), c = await ctxAdmin();
  if (!p?.test || !c) return;
  const { data: secret } = await c.sb.rpc("get_integration_secret", { org: c.orgId, p_provider: id });
  const { data: list } = await c.sb.rpc("list_integrations", { org: c.orgId });
  const settings = (list as any[])?.find((i) => i.provider === id)?.settings ?? {};
  const res = secret ? await p.test(secret, settings) : { ok: false, message: "Nenhuma credencial salva" };
  await c.sb.rpc("record_integration_check", { org: c.orgId, p_provider: id, p_ok: res.ok, p_message: res.message });
  revalidatePath("/configuracoes");
}

export async function toggleIntegration(id: string, enabled: boolean) {
  const c = await ctxAdmin();
  if (!c) return;
  await c.sb.rpc("set_integration_enabled", { org: c.orgId, p_provider: id, p_enabled: enabled });
  revalidatePath("/configuracoes");
}
