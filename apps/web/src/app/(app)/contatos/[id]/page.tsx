import { notFound } from "next/navigation";
import { getContext } from "@/lib/supabase/server";
import { requestNoContact } from "./actions";
import { openConversation } from "../../conversas/actions";

const mask = (e: string) => e.replace(/(.{2}).+(@.+)/, "$1•••$2");
const maskPhone = (p: string) => p.replace(/(\+55\d{2})\d+(\d{2})$/, "$1•••••$2");

export default async function Ficha({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { sb, role } = (await getContext())!;
  const { data: c } = await sb.from("contacts").select("*").eq("id", id).maybeSingle();
  if (!c) notFound();
  const [{ data: ph }, { data: em }, { data: sup }, { data: pe }, { data: au }, { data: ap }] = await Promise.all([
    sb.from("contact_phones").select("e164,valid,is_whatsapp").eq("contact_id", id), sb.from("contact_emails").select("email,valid").eq("contact_id", id),
    sb.from("contact_suppressions").select("reason,created_at").eq("contact_id", id).limit(1),
    sb.from("pipeline_events").select("from_stage,to_stage,created_at").eq("contact_id", id), sb.from("audit_events").select("action,created_at,actor_type").eq("entity_type", "contact").eq("entity_id", id),
    sb.from("appointments").select("slot,status").eq("contact_id", id),
  ]);
  const timeline = [...(pe ?? []).map((e) => ({ t: e.created_at, text: `Etapa: ${e.from_stage ?? "—"} → ${e.to_stage}` })), ...(au ?? []).map((e) => ({ t: e.created_at, text: `Ação: ${e.action}` })), { t: c.created_at, text: "Cadastro criado" }].sort((a, b) => +new Date(b.t) - +new Date(a.t));
  const blocked = c.status === "do_not_contact" || !!sup?.length;
  const info = (c.creditor_info ?? {}) as Record<string, string>;
  const canAct = ["master_admin", "admin", "supervisor", "operator"].includes(role ?? "");
  return (
    <div className="space-y-6">
      <header><div className="text-xs text-gold tracking-[.2em]">FICHA ÚNICA</div><h1 className="text-3xl">{c.full_name}</h1>
        <div className="text-sm text-na">Etapa: {c.stage}{blocked && <span className="text-crit"> · NÃO CONTATAR (todos os canais)</span>}</div></header>
      <div className="grid gap-4 md:grid-cols-2">
        <section className="bg-surface border border-line rounded-xl p-5"><h2 className="text-xs text-gold uppercase tracking-wider mb-2">Contatos</h2>
          <ul className="text-sm space-y-1">{ph?.map((p) => <li key={p.e164}>{maskPhone(p.e164)} <span className="text-xs text-na">{p.valid ? "estrutura válida" : "inválido"}</span></li>)}{em?.map((e) => <li key={e.email}>{mask(e.email)}</li>)}{!ph?.length && !em?.length && <li className="text-na">Sem contatos</li>}</ul>
          <p className="text-[11px] text-na mt-2">Dados parcialmente ocultos na tela.</p></section>
        <section className="bg-surface border border-line rounded-xl p-5"><h2 className="text-xs text-gold uppercase tracking-wider mb-2">Precatório</h2>
          <dl className="text-sm space-y-1">{Object.keys(info).length ? Object.entries(info).map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-na">{k}</dt><dd>{v}</dd></div>) : <div className="text-na">Sem dados do precatório</div>}</dl></section>
      </div>
      {canAct && !blocked && <section className="flex flex-wrap gap-2">{([["whatsapp", "WhatsApp"], ["email", "E-mail"], ["voice", "Ligação"]] as const).map(([k, l]) => <form key={k} action={openConversation.bind(null, id, k)}><button className="border border-line rounded px-3 py-1.5 text-xs hover:border-gold">Abrir conversa: {l}</button></form>)}<a href={`/agenda?contact=${id}`} className="border border-gold text-gold rounded px-3 py-1.5 text-xs">Agendar reunião</a></section>}
      {ap?.length ? <section className="bg-surface border border-line rounded-xl p-5 text-sm"><h2 className="text-xs text-gold uppercase tracking-wider mb-2">Reuniões</h2>{ap.map((a, i) => <div key={i}>{String(a.slot)} · {a.status}</div>)}</section> : null}
      <section><h2 className="text-xs text-gold uppercase tracking-wider mb-3">Linha do tempo</h2>
        <ol className="bg-surface border border-line rounded-xl divide-y divide-line text-sm">{timeline.map((e, i) => <li key={i} className="p-3 flex justify-between gap-3"><span>{e.text}</span><span className="text-xs text-na">{new Date(e.t).toLocaleString("pt-BR")}</span></li>)}</ol></section>
      {canAct && !blocked && <form action={requestNoContact.bind(null, id)} className="bg-surface border border-crit/40 rounded-xl p-5 flex flex-wrap gap-2 items-center"><input name="reason" required minLength={3} placeholder="Motivo / como foi solicitado" className="flex-1 min-w-52 bg-bg border border-line rounded p-2 text-sm" /><button className="border border-crit text-crit rounded px-4 py-2 text-sm">Registrar pedido de não contato</button><p className="w-full text-xs text-na">Bloqueia todos os canais e impede reativação por nova importação. Só administrador remove uma restrição.</p></form>}
    </div>
  );
}
