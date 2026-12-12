import Link from "next/link";
import { getContext } from "@/lib/supabase/server";
import { CRITERIA } from "@/lib/lara-gen/eval";
import { review } from "./actions";

export default async function AuditoriaIA({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const sp = await searchParams; const { sb, orgId, role } = (await getContext())!;
  if (!["master_admin", "admin", "supervisor"].includes(role ?? "")) return <p className="text-warn">Acesso restrito a supervisores e administradores.</p>;
  const f = sp.f === "all" ? "all" : "pending";
  let q = sb.from("ai_evaluations").select("id,conversation_id,score,criteria,flags,violations,raw_ok,human_status,human_note,created_at,model").eq("organization_id", orgId!).order("created_at", { ascending: false }).limit(80);
  if (f === "pending") q = q.eq("human_status", "pending");
  const [{ data }, { data: stat }] = await Promise.all([q, sb.from("ai_interactions").select("action,via,guard_flags,in_tokens,out_tokens").eq("organization_id", orgId!).gte("created_at", new Date(Date.now() - 7 * 864e5).toISOString())]);
  const ev = (data as any[] | null) ?? [], st = (stat as any[] | null) ?? [];
  const n = (fn: (r: any) => boolean) => st.filter(fn).length;
  const avg = ev.length ? Math.round(ev.reduce((s, e) => s + e.score, 0) / ev.length) : null;
  return (
    <div className="space-y-5">
      <h1 className="text-3xl">Auditoria da Lara</h1>
      <p className="text-xs text-na">Cada resposta automática é avaliada por um auditor independente (nota 0 a 100, com evidência por critério) e verificada por regras fixas. Itens com nota baixa, violação ou avaliação incompleta aguardam revisão humana.</p>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">{[["Respostas (7 dias)", st.length], ["Encaminhadas p/ humano", n((r) => r.action === "handoff" || r.action === "deceased")], ["Pedidos de não contato", n((r) => r.action === "optout")], ["Bloqueadas por guardrail", n((r) => r.guard_flags?.length)], ["Nota média (lista)", avg ?? "—"]].map(([l, v]) => <div key={String(l)} className="bg-surface border border-line rounded-xl p-3"><div className="text-2xl text-gold">{v}</div><div className="text-xs text-na">{l}</div></div>)}</div>
      <div className="flex gap-2 text-xs">{[["pending", "Aguardando revisão"], ["all", "Todas"]].map(([k, l]) => <Link key={k} href={`/lara/auditoria?f=${k}`} className={`rounded px-3 py-1 border ${f === k ? "border-gold text-gold" : "border-line text-na"}`}>{l}</Link>)}</div>
      <ul className="space-y-3">{ev.map((e) => (
        <li key={e.id} className="bg-surface border border-line rounded-xl p-4 space-y-2">
          <div className="flex flex-wrap justify-between gap-2 text-sm"><span className={e.score >= 85 ? "text-ok" : e.score >= 70 ? "text-warn" : "text-crit"}>Nota {e.score}{!e.raw_ok ? " · avaliação incompleta" : ""}</span><span className="text-xs text-na">{new Date(e.created_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} · {e.human_status}</span></div>
          {e.violations?.length > 0 && <p className="text-xs text-crit">Violações detectadas: {e.violations.join(", ")}</p>}
          <details className="text-xs text-na"><summary className="cursor-pointer">critérios e evidências</summary><ul className="mt-1 space-y-1">{CRITERIA.map((c) => { const x = e.criteria?.[c.id]; return <li key={c.id}><b>{c.label}:</b> {x?.score ?? "—"} {x?.evidence && x.evidence !== "n/a" ? `· “${x.evidence}”` : ""} {x?.note ? `· ${x.note}` : ""}</li>; })}</ul></details>
          <div className="flex flex-wrap gap-2 items-center">{e.conversation_id && <Link href={`/conversas?c=${e.conversation_id}`} className="text-xs text-gold">Abrir conversa</Link>}
            {e.human_status === "pending" && <form className="flex gap-1"><input name="note" placeholder="Observação" className="bg-bg border border-line rounded p-1.5 text-xs" /><button formAction={review.bind(null, e.id, "approved")} className="border border-ok text-ok rounded px-2 text-xs">Aprovar</button><button formAction={review.bind(null, e.id, "rejected")} className="border border-crit text-crit rounded px-2 text-xs">Reprovar</button></form>}
            {e.human_note && <span className="text-xs text-na">Nota do revisor: {e.human_note}</span>}</div>
        </li>))}{!ev.length && <li className="text-sm text-na">Nada para revisar. Quando a Lara responder conversas reais, as avaliações aparecem aqui.</li>}</ul>
    </div>
  );
}
