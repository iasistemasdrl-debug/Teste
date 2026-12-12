"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";
import { idHash } from "@/lib/hash";

// Pedido de não contato: bloqueia em todos os canais, inclusive se a pessoa reaparecer em nova importação (hash dos identificadores)
export async function requestNoContact(id: string, fd: FormData) {
  id = z.string().uuid().parse(id);
  const reason = z.string().min(3).max(300).safeParse(String(fd.get("reason") ?? ""));
  const c = await getContext();
  if (!reason.success || !c?.orgId || !["master_admin", "admin", "supervisor", "operator"].includes(c.role ?? "")) return;
  const [{ data: ct }, { data: ph }, { data: em }] = await Promise.all([
    c.sb.from("contacts").select("document_hash").eq("id", id).single(),
    c.sb.from("contact_phones").select("e164").eq("contact_id", id),
    c.sb.from("contact_emails").select("email").eq("contact_id", id),
  ]);
  const hashes = [...(ct?.document_hash ? [ct.document_hash] : []), ...(ph ?? []).map((p) => idHash("phone", p.e164)), ...(em ?? []).map((e) => idHash("email", e.email))];
  const rows = [{ organization_id: c.orgId, contact_id: id, channel: "all", identifier_hash: null as string | null, reason: reason.data, source: "pedido do titular (registrado por operador)" },
    ...hashes.map((h) => ({ organization_id: c.orgId!, contact_id: id, channel: "all", identifier_hash: h, reason: reason.data, source: "pedido do titular (registrado por operador)" }))];
  await c.sb.from("contact_suppressions").insert(rows);
  await c.sb.from("contacts").update({ status: "do_not_contact" }).eq("id", id);
  await c.sb.rpc("move_contact_stage", { p_contact: id, p_to: "encerrado" });
  await c.sb.rpc("log_audit", { org: c.orgId, p_action: "contact.no_contact", p_entity_type: "contact", p_entity_id: id, p_details: { identifiers: hashes.length } });
  revalidatePath(`/contatos/${id}`);
}
