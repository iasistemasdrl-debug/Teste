import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { idHash } from "./hash";
import { normalizeCpf, normalizeEmail, normalizePhoneBR } from "./normalize";

export type RawRow = { name?: string; cpf?: string; phones?: string[]; emails?: string[]; processo?: string; precatorio?: string; ente?: string; titular?: string };
export type Stats = { total: number; novos: number; ja_cadastrados: number; restritos: number; duplicados_no_arquivo: number; sem_nome: number; cpf_invalido: number; telefones_validos: number; telefones_invalidos: number; emails: number };
export const emptyStats = (): Stats => ({ total: 0, novos: 0, ja_cadastrados: 0, restritos: 0, duplicados_no_arquivo: 0, sem_nome: 0, cpf_invalido: 0, telefones_validos: 0, telefones_invalidos: 0, emails: 0 });

type Plan = {
  stats: Stats;
  newContacts: { id: string; row: any }[];
  addToExisting: { contactId: string; phones: string[]; emails: string[] }[];
};

const chunk = <T,>(a: T[], n = 200) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

export async function buildPlan(sb: SupabaseClient, org: string, rows: RawRow[], seen: Set<string>): Promise<Plan> {
  const stats = emptyStats();
  const norm = rows.map((r) => {
    const cpfRaw = (r.cpf ?? "").trim();
    const cpf = cpfRaw ? normalizeCpf(cpfRaw) : null;
    const phones: string[] = []; let inv = 0;
    for (const p of r.phones ?? []) { if (!p?.trim()) continue; const n = normalizePhoneBR(p); if ("e164" in n) { if (!phones.includes(n.e164)) phones.push(n.e164); } else inv++; }
    const emails = [...new Set((r.emails ?? []).map((e) => normalizeEmail(e)).filter(Boolean) as string[])];
    return { r, name: (r.name ?? "").trim().slice(0, 200), cpfRaw, cpf, phones, emails, inv };
  });
  const cpfHashes = norm.flatMap((n) => (n.cpf ? [idHash("cpf", n.cpf)] : []));
  const allPhones = norm.flatMap((n) => n.phones);
  const allEmails = norm.flatMap((n) => n.emails);
  const suppIds = [...cpfHashes, ...allPhones.map((p) => idHash("phone", p)), ...allEmails.map((e) => idHash("email", e))];

  const suppressed = new Set<string>(), cpfMap = new Map<string, string>(), phoneMap = new Map<string, string>(), emailMap = new Map<string, string>();
  for (const c of chunk(suppIds)) { const { data } = await sb.from("contact_suppressions").select("identifier_hash").eq("organization_id", org).in("identifier_hash", c); data?.forEach((d) => suppressed.add(d.identifier_hash!)); }
  for (const c of chunk(cpfHashes)) { const { data } = await sb.from("contacts").select("id,document_hash").eq("organization_id", org).in("document_hash", c); data?.forEach((d) => cpfMap.set(d.document_hash!, d.id)); }
  for (const c of chunk(allPhones)) { const { data } = await sb.from("contact_phones").select("contact_id,e164").eq("organization_id", org).in("e164", c); data?.forEach((d) => phoneMap.set(d.e164, d.contact_id)); }
  for (const c of chunk(allEmails)) { const { data } = await sb.from("contact_emails").select("contact_id,email").eq("organization_id", org).in("email", c); data?.forEach((d) => emailMap.set(d.email, d.contact_id)); }

  const plan: Plan = { stats, newContacts: [], addToExisting: [] };
  for (const n of norm) {
    stats.total++;
    stats.telefones_invalidos += n.inv;
    if (n.cpfRaw && !n.cpf) stats.cpf_invalido++;
    if (!n.name) { stats.sem_nome++; continue; }
    const ids = [...(n.cpf ? [idHash("cpf", n.cpf)] : []), ...n.phones.map((p) => idHash("phone", p)), ...n.emails.map((e) => idHash("email", e))];
    if (ids.some((i) => suppressed.has(i))) { stats.restritos++; continue; } // nunca reativa
    const keys = [...(n.cpf ? ["c:" + n.cpf] : []), ...n.phones.map((p) => "p:" + p), ...n.emails.map((e) => "e:" + e)];
    if (keys.some((k) => seen.has(k))) { stats.duplicados_no_arquivo++; continue; }
    keys.forEach((k) => seen.add(k));
    stats.telefones_validos += n.phones.length; stats.emails += n.emails.length;
    const existing = (n.cpf && cpfMap.get(idHash("cpf", n.cpf))) || n.phones.map((p) => phoneMap.get(p)).find(Boolean) || n.emails.map((e) => emailMap.get(e)).find(Boolean);
    if (existing) { stats.ja_cadastrados++; plan.addToExisting.push({ contactId: existing, phones: n.phones, emails: n.emails }); continue; }
    stats.novos++;
    plan.newContacts.push({ id: randomUUID(), row: n });
  }
  return plan;
}

export async function applyPlan(sb: SupabaseClient, org: string, importId: string, plan: Plan) {
  for (const c of chunk(plan.newContacts)) {
    const { error } = await sb.from("contacts").insert(c.map(({ id, row }) => ({
      id, organization_id: org, full_name: row.name, source_import_id: importId,
      document_hash: row.cpf ? idHash("cpf", row.cpf) : null,
      creditor_info: Object.fromEntries(Object.entries({ processo: row.r.processo, precatorio: row.r.precatorio, ente_devedor: row.r.ente, titularidade: row.r.titular }).filter(([, v]) => v && String(v).trim())),
    })));
    if (error) throw new Error("contacts: " + error.message);
    const phones = c.flatMap(({ id, row }) => row.phones.map((e164: string) => ({ organization_id: org, contact_id: id, e164 })));
    const emails = c.flatMap(({ id, row }) => row.emails.map((email: string) => ({ organization_id: org, contact_id: id, email })));
    if (phones.length) { const { error: e } = await sb.from("contact_phones").upsert(phones, { onConflict: "organization_id,e164", ignoreDuplicates: true }); if (e) throw new Error("phones: " + e.message); }
    if (emails.length) { const { error: e } = await sb.from("contact_emails").upsert(emails, { onConflict: "organization_id,email", ignoreDuplicates: true }); if (e) throw new Error("emails: " + e.message); }
  }
  for (const a of plan.addToExisting) {
    if (a.phones.length) await sb.from("contact_phones").upsert(a.phones.map((e164) => ({ organization_id: org, contact_id: a.contactId, e164 })), { onConflict: "organization_id,e164", ignoreDuplicates: true });
    if (a.emails.length) await sb.from("contact_emails").upsert(a.emails.map((email) => ({ organization_id: org, contact_id: a.contactId, email })), { onConflict: "organization_id,email", ignoreDuplicates: true });
  }
}
