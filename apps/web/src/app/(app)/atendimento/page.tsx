import Link from "next/link";
import { getContext } from "@/lib/supabase/server";
import { distributeWaiting, enroll, setAvailable } from "./actions";
import { AutoRefresh } from "./refresh";

const CH: Record<string, string> = { whatsapp: "WhatsApp", email: "E-mail", voice: "Ligação" };
const METHOD: Record<string, string> = { rodizio: "Fila da vez", dono_anterior: "Já era dela", supervisor: "Supervisão" };
const sp2 = (d: Date) => d.toISOString().slice(0, 10);

export default async function Atendimento({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const sp = await searchParams;
  const { sb, orgId, user, role } = (await getContext())!;
  const sup = ["master_admin", "admin", "supervisor"].includes(role ?? "");
  const { data: mine } = await sb.from("attendants").select("available,turns").eq("organization_id", orgId!).eq("user_id", user.id).maybeSingle();
  const { data: cases } = await sb.from("conversations").select("id,channel,last_message_at,contacts!inner(full_name)").eq("organization_id", orgId!).eq("assigned_to", user.id).eq("mode", "human").eq("status", "open").order("last_message_at", { ascending: false }).limit(100);
  const now = new Date(); const from = sp2(new Date(now.getFullYear(), now.getMonth(), 1)); const to = sp2(now);
  const [ov, staff, waiting, recent] = sup ? await Promise.all([
    sb.rpc("distribution_overview", { org: orgId!, p_from: from, p_to: to }), sb.rpc("list_staff", { org: orgId! }),
    sb.from("conversations").select("id", { count: "exact", head: true }).eq("organization_id", orgId!).eq("mode", "human").eq("status", "open").is("assigned_to", null),
    sb.from("lead_assignments").select("id,method,turn,reason,created_at,user_id,conversation_id,conversations(contacts(full_name))").eq("organization_id", orgId!).order("created_at", { ascending: false }).limit(25),
  ]) : [null, null, null, null];
  const names = new Map((staff?.data as any[] | null)?.map((s) => [s.user_id, s.full_name]) ?? []);
  const enrolled = new Set((ov?.data as any[] | null)?.map((o) => o.user_id) ?? []);
  return (
    <div className="space-y-6">
      <AutoRefresh />
      <h1 className="text-3xl">Atendimento</h1>
      {sp.erro && <p role="alert" className="text-crit text-sm">{sp.erro}</p>}
      {sp.ok && <p className="text-ok text-sm">{sp.ok}</p>}

      <section className="bg-surface border border-line rounded-xl p-5 space-y-3">
        <h2 className="text-xs text-gold uppercase tracking-wider">Meus credores</h2>
        {!mine ? <p className="text-sm text-na">Você não está na fila de atendimento. Peça à supervisão para incluir você.</p> : <>
          <div className="flex flex-wrap items-center gap-3">
            <span className={`text-sm ${mine.available ? "text-ok" : "text-warn"}`}>{mine.available ? "Você está DISPONÍVEL: recebe o próximo credor da vez." : "Você está em PAUSA: não recebe novos credores."}</span>
            <form action={setAvailable.bind(null, user.id, !mine.available)}><button className={`rounded px-4 py-2 text-sm font-semibold ${mine.available ? "border border-line text-na" : "bg-gold text-bg"}`}>{mine.available ? "Entrar em pausa" : "Ficar disponível"}</button></form>
          </div></>}
        {cases?.length ? <ul className="space-y-2">{(cases as any[]).map((c) => (
          <li key={c.id}><Link href={`/conversas?c=${c.id}`} className="flex items-center justify-between border border-line hover:border-gold rounded-lg p-3">
            <span><span className="text-base">{c.contacts.full_name}</span><span className="block text-xs text-na">{CH[c.channel]} · última mensagem {c.last_message_at ? new Date(c.last_message_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "—"}</span></span>
            <span className="bg-gold text-bg rounded px-3 py-1.5 text-sm font-semibold">Atender</span></Link></li>))}</ul>
          : <p className="text-sm text-na">Nenhum credor aguardando você agora. Esta tela atualiza sozinha.</p>}
      </section>

      {sup && <>
        <section className="bg-surface border border-line rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xs text-gold uppercase tracking-wider">Fila da vez · transparência de comissão (mês atual)</h2>
            <form action={distributeWaiting} className="flex items-center gap-2"><span className={`text-xs ${(waiting?.count ?? 0) > 0 ? "text-warn" : "text-na"}`}>Aguardando atendente: {waiting?.count ?? 0}</span><button className="border border-gold text-gold rounded px-3 py-1 text-xs">Distribuir agora</button></form></div>
          <p className="text-xs text-na">Regra: quem recebeu menos e está disponível recebe o próximo; empate é sorteio; ninguém recebe o 2º antes de todas receberem o 1º. Credor que já tem dona volta para ela, sem gastar a vez. Titular possivelmente falecido não entra na fila: fica com a supervisão.</p>
          <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-xs text-na"><th className="py-1 pr-3">Atendente</th><th className="pr-3">Situação</th><th className="pr-3">Vez (total)</th><th className="pr-3">Recebidos no mês</th><th className="pr-3">Fila da vez</th><th className="pr-3">Já eram dela</th><th className="pr-3">Supervisão</th><th className="pr-3">Em aberto</th></tr></thead>
            <tbody>{(ov?.data as any[] | null)?.map((o) => <tr key={o.user_id} className="border-t border-line"><td className="py-1.5 pr-3">{o.full_name}</td>
              <td className={`pr-3 ${o.available ? "text-ok" : "text-warn"}`}>{o.available ? "Disponível" : "Pausa"}</td><td className="pr-3">{o.turns}</td><td className="pr-3">{o.received}</td><td className="pr-3">{o.via_rodizio}</td><td className="pr-3">{o.via_dono}</td><td className="pr-3">{o.via_supervisor}</td><td className="pr-3">{o.open_cases}</td>
              <td><form action={setAvailable.bind(null, o.user_id, !o.available)} className="inline"><button className="text-xs text-gold mr-2">{o.available ? "Pausar" : "Disponibilizar"}</button></form><form action={enroll.bind(null, o.user_id, false)} className="inline"><button className="text-xs text-na">Remover da fila</button></form></td></tr>)}
              {!ov?.data?.length && <tr><td colSpan={9} className="py-3 text-na text-xs">Nenhuma atendente na fila. Inclua abaixo.</td></tr>}</tbody></table></div>
          <div className="border-t border-line pt-3"><div className="text-xs text-na mb-1">Incluir pessoa da equipe na fila da vez</div>
            <div className="flex flex-wrap gap-2">{(staff?.data as any[] | null)?.filter((s) => !enrolled.has(s.user_id)).map((s) => <form key={s.user_id} action={enroll.bind(null, s.user_id, true)}><button className="border border-line hover:border-gold rounded px-3 py-1 text-xs">{s.full_name} · {s.role}</button></form>)}</div></div>
        </section>
        <section className="bg-surface border border-line rounded-xl p-5 space-y-2">
          <h2 className="text-xs text-gold uppercase tracking-wider">Últimas distribuições (trilha para conferência)</h2>
          <ul className="text-xs divide-y divide-line">{(recent?.data as any[] | null)?.map((a) => <li key={a.id} className="py-1.5 flex flex-wrap gap-x-3"><span className="text-na">{new Date(a.created_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</span><span>{a.conversations?.contacts?.full_name ?? "—"}</span><span>→ {names.get(a.user_id) ?? "sem responsável"}</span><span className="text-gold">{METHOD[a.method]}{a.turn ? ` · vez ${a.turn}` : ""}</span>{a.method === "supervisor" && <span className="text-na">motivo: {a.reason}</span>}</li>)}
            {!recent?.data?.length && <li className="py-2 text-na">Nenhuma distribuição ainda.</li>}</ul>
        </section></>}
    </div>
  );
}
