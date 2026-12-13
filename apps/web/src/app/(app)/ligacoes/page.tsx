import { getContext } from "@/lib/supabase/server";
const ST: Record<string, string> = { dialing: "Discando", ringing: "Chamando", answered: "Atendida", completed: "Concluída", no_answer: "Sem atendimento", busy: "Ocupado", failed: "Falhou", voicemail: "Caixa postal" };
const OUT: Record<string, string> = { none: "—", interested: "Interessado", not_interested: "Sem interesse", callback: "Retornar", optout: "Pediu para não ser contatado", wrong_number: "Número errado", handoff: "Passou para atendente" };
const PAGE = 25;
export default async function Ligacoes({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const sp = await searchParams; const page = Math.max(1, Number(sp.p) || 1);
  const { sb, orgId } = (await getContext())!;
  const { data, count } = await sb.from("calls").select("id,status,outcome,started_at,duration_s,hangup_cause,contacts(full_name),channel_lines(label)", { count: "exact" }).eq("organization_id", orgId!).order("started_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE));
  return (<div className="space-y-4"><h1 className="text-3xl">Ligações</h1>
    <p className="text-xs text-warn">O motor de chamadas ainda não está ativo: esta lista mostra apenas ligações que o sistema realmente registrar. Não há transcrições nem áudios de demonstração.</p>
    <div className="bg-surface border border-line rounded-xl overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-xs text-na"><th className="p-2">Quando</th><th>Credor</th><th>Linha</th><th>Situação</th><th>Resultado</th><th>Duração</th></tr></thead>
      <tbody>{(data as any[] | null)?.map((c) => <tr key={c.id} className="border-t border-line"><td className="p-2">{new Date(c.started_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</td><td>{c.contacts?.full_name ?? "—"}</td><td>{c.channel_lines?.label ?? "—"}</td><td>{ST[c.status] ?? c.status}</td><td>{OUT[c.outcome ?? "none"]}</td><td>{c.duration_s != null ? `${Math.floor(c.duration_s / 60)}m${String(c.duration_s % 60).padStart(2, "0")}s` : "—"}</td></tr>)}
        {!data?.length && <tr><td colSpan={6} className="p-4 text-na text-xs">Nenhuma ligação registrada.</td></tr>}</tbody></table></div>
    <div className="flex gap-3 text-xs text-na items-center">{page > 1 && <a className="text-gold" href={`/ligacoes?p=${page - 1}`}>← Anterior</a>}<span>Página {page} de {pages}</span>{page < pages && <a className="text-gold" href={`/ligacoes?p=${page + 1}`}>Próxima →</a>}</div></div>);
}
