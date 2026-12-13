import Link from "next/link";
import { getContext } from "@/lib/supabase/server";
import { assign, recordInbound, sendMessage, setMode } from "./actions";
import { AutoBrief, Composer } from "./brief-ui";

const CH: Record<string, string> = { whatsapp: "WhatsApp", email: "E-mail", voice: "Ligação" };
const DELIV: Record<string, string> = { recorded: "", queued: "na fila (canal ainda não conectado)", sent: "enviada", delivered: "entregue", failed: "falhou" };
const mask = (e: string) => e.replace(/(.{2}).+(@.+)/, "$1•••$2"); const maskP = (p: string) => p.replace(/(\+55\d{2})\d+(\d{2})$/, "$1•••••$2");
const FILTERS: [string, string][] = [["all", "Todas"], ["ai", "Lara"], ["human", "Humano"], ["none", "Sem responsável"]];

export default async function Conversas({ searchParams }: { searchParams: Promise<{ c?: string; f?: string; q?: string; erro?: string }> }) {
  const sp = await searchParams;
  const { sb, orgId, user, role } = (await getContext())!; const sup = ["master_admin", "admin", "supervisor"].includes(role ?? "");
  const f = FILTERS.some(([k]) => k === sp.f) ? sp.f! : "all"; const q = (sp.q ?? "").trim().slice(0, 60);
  let list = sb.from("conversations").select("id,channel,mode,assigned_to,last_message_at,contact_id,contacts!inner(full_name)").eq("organization_id", orgId!).eq("status", "open").order("last_message_at", { ascending: false }).limit(100);
  if (f === "ai" || f === "human") list = list.eq("mode", f); if (f === "none") list = list.is("assigned_to", null);
  if (q) list = list.ilike("contacts.full_name", `%${q.replace(/[%_]/g, "")}%`);
  const [{ data: convs }, { data: staff }, { data: ints }] = await Promise.all([list, sb.rpc("list_staff", { org: orgId! }), sb.rpc("list_integrations", { org: orgId! })]);
  const sel = (convs as any[] | null)?.find((x) => x.id === sp.c) ?? null;
  const names = new Map((staff as any[] | null)?.map((s) => [s.user_id, s.full_name]) ?? []);
  const aiOn = (ints as any[] | null)?.some((i) => i.provider === "anthropic" && i.enabled);
  let msgs: any[] = [], contact: any = null, ph: any[] = [], em: any[] = [], brief: any = null, dossier: any = null, briefNeed = false;
  if (sel) {
    const [m, c, p, e] = await Promise.all([
      sb.from("conversation_messages").select("id,direction,author,body,delivery_status,created_at").eq("conversation_id", sel.id).order("created_at").limit(300),
      sb.from("contacts").select("id,full_name,stage,status").eq("id", sel.contact_id).single(),
      sb.from("contact_phones").select("e164").eq("contact_id", sel.contact_id), sb.from("contact_emails").select("email").eq("contact_id", sel.contact_id)]);
    msgs = m.data ?? []; contact = c.data; ph = p.data ?? []; em = e.data ?? [];
    if (sel.mode === "human") {
      const [bf, ds] = await Promise.all([sb.from("lead_briefs").select("summary,suggestion,flags,based_on,created_at").eq("conversation_id", sel.id).maybeSingle(), sb.rpc("lead_dossier", { p_conv: sel.id })]);
      brief = bf.data; dossier = ds.data;
      const total = (dossier?.conversations ?? []).reduce((n: number, cv: any) => n + cv.messages.filter((x: any) => x.dir !== "internal").length, 0) + (dossier?.calls?.length ?? 0);
      briefNeed = !!dossier && (!brief || brief.based_on < total) && sel.assigned_to === user.id;
    }
  }
  const who = (a: string) => (a.startsWith("user:") ? names.get(a.slice(5)) ?? "Equipe" : a);
  return (
    <div className="space-y-3">
      <h1 className="text-3xl">Central de conversas</h1>
      <p className={`text-xs ${aiOn ? "text-ok" : "text-warn"}`}>{aiOn ? "Lara ativa para responder." : "A Lara ainda não responde automaticamente: IA e canais não estão conectados. Respostas da equipe ficam na fila até o canal ser ativado, e nenhuma mensagem real é enviada."}</p>
      {sp.erro && <p role="alert" className="text-crit text-sm">{sp.erro}</p>}
      <div className="grid gap-3 lg:grid-cols-[18rem_1fr_16rem] min-h-[60vh]">
        <aside className="bg-surface border border-line rounded-xl p-3 space-y-3 overflow-y-auto max-h-[75vh]">
          <form className="flex gap-1"><input name="q" defaultValue={q} placeholder="Buscar pessoa" className="flex-1 bg-bg border border-line rounded p-1.5 text-xs" /><input type="hidden" name="f" value={f} /><button className="text-xs text-gold px-2">Ok</button></form>
          <div className="flex flex-wrap gap-1">{FILTERS.map(([k, l]) => <Link key={k} href={`/conversas?f=${k}${q ? `&q=${encodeURIComponent(q)}` : ""}`} className={`text-[11px] rounded px-2 py-1 border ${f === k ? "border-gold text-gold" : "border-line text-na"}`}>{l}</Link>)}</div>
          <ul className="space-y-1">{convs?.length ? (convs as any[]).map((x) => <li key={x.id}><Link href={`/conversas?c=${x.id}&f=${f}${q ? `&q=${encodeURIComponent(q)}` : ""}`} className={`block rounded-lg p-2 text-sm ${sel?.id === x.id ? "bg-bg border border-gold/50" : "hover:bg-surface2"}`}>
            <div className="truncate">{x.contacts.full_name}</div><div className="text-[11px] text-na flex justify-between"><span>{CH[x.channel]} · {x.mode === "ai" ? "Lara" : "Humano"}</span><span>{x.last_message_at ? new Date(x.last_message_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : ""}</span></div></Link></li>) : <li className="text-xs text-na p-2">Nenhuma conversa. Abra uma a partir da ficha da pessoa.</li>}</ul>
        </aside>
        <section className="bg-surface border border-line rounded-xl flex flex-col max-h-[75vh]">
          {!sel ? <div className="m-auto text-na text-sm p-6">Selecione uma conversa.</div> : <>
            <div className="p-3 border-b border-line flex flex-wrap items-center justify-between gap-2"><div><div>{contact?.full_name}</div><div className="text-xs text-na">{CH[sel.channel]}</div></div>
              <div className="flex gap-1"><form action={setMode.bind(null, sel.id, "ai")}><button className={`text-xs rounded px-3 py-1.5 border ${sel.mode === "ai" ? "border-gold text-gold" : "border-line text-na"}`}>Lara atendendo</button></form>
                <form action={setMode.bind(null, sel.id, "human")}><button className={`text-xs rounded px-3 py-1.5 border ${sel.mode === "human" ? "border-gold text-gold" : "border-line text-na"}`}>Atendimento humano</button></form></div></div>
            {sel.mode === "human" && <div className="p-3 border-b border-line bg-bg/40 space-y-1"><div className="flex justify-between items-center"><span className="text-xs text-gold uppercase tracking-wider">Resumo da Lara para a atendente</span><AutoBrief conv={sel.id} need={briefNeed} /></div>
              {brief ? <div className="text-sm whitespace-pre-wrap">{brief.summary}</div> : <div className="text-xs text-na">{briefNeed ? "Gerando o resumo…" : "Resumo ainda não gerado."}</div>}
              {brief?.flags?.length > 0 && <div className="text-[11px] text-warn">Sugestão de resposta removida pelas regras de segurança da Lara. Escreva a resposta com atenção.</div>}</div>}
            <ol className="flex-1 overflow-y-auto p-3 space-y-2">{msgs.map((m) => <li key={m.id} className={`max-w-[85%] rounded-lg p-2 text-sm ${m.direction === "in" ? "bg-bg border border-line" : m.direction === "out" ? "ml-auto bg-gold/15 border border-gold/30" : "mx-auto bg-warn/10 border border-warn/30 text-xs text-center"}`}>
              <div className="whitespace-pre-wrap break-words">{m.body}</div><div className="text-[10px] text-na mt-1">{who(m.author)} · {new Date(m.created_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}{DELIV[m.delivery_status] ? ` · ${DELIV[m.delivery_status]}` : ""}{m.direction === "internal" && m.author !== "sistema" ? " · nota interna" : ""}</div></li>)}{!msgs.length && <li className="text-na text-sm">Sem mensagens.</li>}</ol>
            <Composer action={sendMessage.bind(null, sel.id)} suggestion={brief?.suggestion} />
            <details className="px-3 pb-3 text-xs text-na"><summary className="cursor-pointer">Registrar mensagem recebida manualmente</summary>
              <form action={recordInbound.bind(null, sel.id)} className="mt-2 flex gap-2"><input name="body" required maxLength={4000} placeholder="Texto recebido do contato" className="flex-1 bg-bg border border-line rounded p-1.5" /><button className="border border-line rounded px-3">Registrar</button></form></details></>}
        </section>
        <aside className="bg-surface border border-line rounded-xl p-3 space-y-3 text-sm max-h-[75vh] overflow-y-auto">
          {!contact ? <div className="text-na text-xs">Ficha do contato</div> : <>
            <Link href={`/contatos/${contact.id}`} className="text-gold">{contact.full_name}</Link>
            <div className="text-xs text-na">Etapa: {contact.stage}{contact.status === "do_not_contact" && <span className="text-crit"> · NÃO CONTATAR</span>}</div>
            <ul className="text-xs space-y-1">{ph.map((p) => <li key={p.e164}>{maskP(p.e164)}</li>)}{em.map((e) => <li key={e.email}>{mask(e.email)}</li>)}</ul>
            <div className="text-xs"><span className="text-na">Responsável: </span>{sel.assigned_to ? names.get(sel.assigned_to) ?? "—" : <span className="text-warn">aguardando a fila da vez</span>}</div>
            {sup && <form action={assign.bind(null, sel.id)} className="space-y-1"><label className="text-[11px] text-na">Reatribuir (supervisão, fica registrado)</label>
              <select name="user" defaultValue={sel.assigned_to ?? ""} className="w-full bg-bg border border-line rounded p-1.5 text-xs"><option value="">Sem responsável</option>{(staff as any[] | null)?.map((s) => <option key={s.user_id} value={s.user_id}>{s.full_name}</option>)}</select>
              <input name="reason" required minLength={10} placeholder="Motivo (mín. 10 caracteres)" className="w-full bg-bg border border-line rounded p-1.5 text-xs" />
              <button className="border border-line rounded px-3 py-1 text-xs">Reatribuir</button></form>}
            {dossier && <details className="text-xs"><summary className="cursor-pointer text-gold">Histórico completo do credor ({dossier.calls?.length ?? 0} ligação(ões), {dossier.conversations?.length ?? 0} canal(is))</summary>
              <ul className="mt-2 space-y-1">{(dossier.calls ?? []).map((k: any, i: number) => <li key={i} className="text-na">Ligação {new Date(k.at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}: {k.status}{k.outcome && k.outcome !== "none" ? ` · ${k.outcome}` : ""}{k.duration_s != null ? ` · ${k.duration_s}s` : ""}</li>)}</ul>
              {(dossier.conversations ?? []).filter((cv: any) => cv.id !== sel.id).map((cv: any) => <div key={cv.id} className="mt-2"><div className="text-gold">{CH[cv.channel]}</div><ul className="space-y-1">{cv.messages.slice(-8).map((m: any, i: number) => <li key={i} className="text-na"><b>{m.dir === "in" ? "Credor" : m.dir === "internal" ? "Sistema" : m.author === "lara" ? "Lara" : "Equipe"}:</b> {m.body}</li>)}</ul></div>)}</details>}
            <Link href={`/agenda?contact=${contact.id}`} className="block text-center border border-gold text-gold rounded py-1.5 text-xs">Agendar reunião</Link></>}
        </aside>
      </div>
    </div>
  );
}
