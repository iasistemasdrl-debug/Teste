"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";
import { connectInstance, createInstance, lineStatus, validSub } from "@/lib/uazapi";

async function admin() {
  const c = await getContext();
  if (!c?.orgId || !["master_admin", "admin"].includes(c.role ?? "")) return null;
  return c as typeof c & { orgId: string };
}
const go = (erro?: string, ok?: string): never => redirect(`/numeros?${erro ? `erro=${encodeURIComponent(erro.slice(0, 200))}` : `ok=${encodeURIComponent(ok ?? "Salvo.")}`}`);
const phone = z.string().regex(/^\+55\d{10,11}$/, "Número no formato +55DDNÚMERO");

async function uazapiAccount(c: NonNullable<Awaited<ReturnType<typeof admin>>>) {
  const { data: list } = await c.sb.rpc("list_integrations", { org: c.orgId });
  const it = (list as any[])?.find((i) => i.provider === "uazapi");
  const sub = String(it?.settings?.subdomain ?? "");
  return { sub, has: !!it?.has_secret && validSub(sub), c };
}

export async function addWhatsappLine(fd: FormData) {
  const c = await admin(); if (!c) return go("Somente administrador cadastra números.");
  const label = String(fd.get("label") ?? "").trim().slice(0, 60);
  const e164 = phone.safeParse(String(fd.get("e164") ?? "").trim()); if (!e164.success) return go(e164.error.issues[0].message);
  const limit = z.coerce.number().int().min(1).max(5000).catch(60).parse(fd.get("limit"));
  const mode = String(fd.get("mode") ?? "create");
  const acc = await uazapiAccount(c); let token = String(fd.get("token") ?? "").trim();
  if (!validSub(acc.sub)) return go("Configure primeiro o servidor UAZAPI (subdomínio) em Configurações.");
  if (mode === "create") {
    if (!acc.has) return go("Salve o admin token da UAZAPI em Configurações para criar instâncias.");
    const { data: adm } = await c.sb.rpc("get_integration_secret", { org: c.orgId, p_provider: "uazapi" });
    const r = await createInstance(acc.sub, String(adm), label.replace(/[^\w -]/g, "") || "lara");
    if (!r.ok) return go(r.message);
    token = r.token;
  } else if (token.length < 8) return go("Informe o token da instância.");
  const { error } = await c.sb.rpc("save_line", { org: c.orgId, p_id: null, p_kind: "whatsapp", p_label: label, p_e164: e164.data, p_settings: { subdomain: acc.sub }, p_secret: token, p_daily_limit: limit });
  revalidatePath("/numeros"); return go(error?.message, "Número cadastrado. Conecte o WhatsApp (QR Code) e teste.");
}

export async function addSipLine(fd: FormData) {
  const c = await admin(); if (!c) return go("Somente administrador cadastra linhas SIP.");
  const s = z.object({
    label: z.string().trim().min(2).max(60), host: z.string().trim().regex(/^[a-zA-Z0-9.-]{3,120}$/, "Servidor SIP inválido"),
    port: z.coerce.number().int().min(1).max(65535).default(5060), username: z.string().trim().min(1).max(80),
    transport: z.enum(["udp", "tcp", "tls"]).default("udp"), e164: z.string().trim().regex(/^\+55\d{10,11}$/, "Número no formato +55DDNÚMERO"),
    max_channels: z.coerce.number().int().min(1).max(500).default(5), password: z.string().min(1).max(200),
  }).safeParse(Object.fromEntries(fd));
  if (!s.success) return go(s.error.issues[0].message);
  const { password, label, e164, ...rest } = s.data;
  const { error } = await c.sb.rpc("save_line", { org: c.orgId, p_id: null, p_kind: "sip", p_label: label, p_e164: e164, p_settings: rest, p_secret: password, p_daily_limit: 1000 });
  revalidatePath("/numeros"); return go(error?.message, "Linha SIP cadastrada. Clique em 'Testar registro': quem executa é o gateway de telefonia.");
}

export async function testLine(id: string) {
  const c = await admin(); if (!c) return go("Não autorizado.");
  const lid = z.string().uuid().parse(id);
  const { data: l } = await c.sb.from("channel_lines").select("kind,settings").eq("id", lid).single();
  if (l?.kind === "sip") {
    const { error } = await c.sb.rpc("request_line_test", { org: c.orgId, p_line: lid });
    revalidatePath("/numeros"); return go(error?.message, "Teste de registro SIP solicitado. O gateway de telefonia executa em segundos; atualize a página.");
  }
  if (!l || l.kind !== "whatsapp") return go("Linha inválida.");
  const { data: tok } = await c.sb.rpc("get_line_secret", { org: c.orgId, p_id: lid });
  const r = await lineStatus(String((l.settings as any)?.subdomain ?? ""), String(tok ?? ""));
  await c.sb.rpc("record_line_check", { org: c.orgId, p_id: lid, p_ok: r.ok, p_message: r.message });
  revalidatePath("/numeros"); return go(r.ok ? undefined : r.message, r.message);
}

export async function toggleLine(id: string, enabled: boolean) {
  const c = await admin(); if (!c) return go("Não autorizado.");
  const { error } = await c.sb.rpc("set_line_enabled", { org: c.orgId, p_id: z.string().uuid().parse(id), p_enabled: enabled });
  revalidatePath("/numeros"); return go(error?.message, enabled ? "Linha ativada." : "Linha desativada.");
}

export type QrState = { message?: string; qr?: string | null; pair?: string | null };
export async function connectLine(_: QrState, fd: FormData): Promise<QrState> {
  const c = await admin(); if (!c) return { message: "Não autorizado." };
  const lid = z.string().uuid().safeParse(fd.get("id")); if (!lid.success) return { message: "Linha inválida." };
  const { data: l } = await c.sb.from("channel_lines").select("kind,settings,e164").eq("id", lid.data).single();
  if (!l || l.kind !== "whatsapp") return { message: "Apenas linhas WhatsApp." };
  const { data: tok } = await c.sb.rpc("get_line_secret", { org: c.orgId, p_id: lid.data });
  const r = await connectInstance(String((l.settings as any)?.subdomain ?? ""), String(tok ?? ""), fd.get("pair") === "on" ? l.e164 : null);
  if (!r.ok) return { message: r.message };
  const qr = r.qr && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(r.qr) ? r.qr : null;
  return { message: qr || r.pair ? "Leia o QR Code (ou use o código) no WhatsApp > Aparelhos conectados, depois clique em Testar." : "A UAZAPI não devolveu QR/código; a instância pode já estar conectada. Clique em Testar.", qr, pair: r.pair };
}
