import { getContext } from "@/lib/supabase/server";
import { fmtCell, type Report } from "@/lib/report-files";

const ALL: { id: string; name: string; desc: string; roles: string[] }[] = [
  { id: "executivo", name: "Executivo", desc: "Funil, campanhas, conversas, mensagens e pedidos de não contato.", roles: ["master_admin", "admin", "supervisor"] },
  { id: "fila", name: "Filas e envios", desc: "Jobs por fila e situação, falhas, bloqueios e linhas de envio.", roles: ["master_admin", "admin", "supervisor"] },
  { id: "protecao", name: "Proteção e incidentes", desc: "Disjuntores, incidentes, números e alertas.", roles: ["master_admin", "admin", "supervisor"] },
  { id: "ia", name: "Qualidade da Lara (IA)", desc: "Respostas, notas do auditor, violações, simulador e base de conhecimento.", roles: ["master_admin", "admin", "supervisor"] },
  { id: "custos", name: "Custos", desc: "Custos por provedor, tipo e mês.", roles: ["master_admin", "admin", "finance"] },
  { id: "auditoria", name: "Auditoria", desc: "Ações registradas e últimos eventos (sem identificar credores).", roles: ["master_admin", "admin"] },
];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const inp = "bg-bg border border-line rounded p-2 text-sm";

export default async function Relatorios({ searchParams }: { searchParams: Promise<{ kind?: string; de?: string; ate?: string }> }) {
  const sp = await searchParams; const { sb, orgId, role } = (await getContext())!;
  const mine = ALL.filter((r) => r.roles.includes(role ?? ""));
  if (!mine.length) return <p className="text-warn">Seu perfil não tem acesso a relatórios.</p>;
  const today = new Date(), de = /^\d{4}-\d{2}-\d{2}$/.test(sp.de ?? "") ? sp.de! : iso(new Date(+today - 29 * 864e5)), ate = /^\d{4}-\d{2}-\d{2}$/.test(sp.ate ?? "") ? sp.ate! : iso(today);
  const kind = mine.find((r) => r.id === sp.kind)?.id ?? mine[0].id;
  let rep: Report | null = null, err = "";
  if (sp.kind) { const { data, error } = await sb.rpc("report_data", { org: orgId!, p_kind: kind, p_from: de, p_to: ate, p_fmt: "tela" }); if (error) err = error.message; else rep = data as Report; }
  return (
    <div className="space-y-5">
      <h1 className="text-3xl">Relatórios</h1>
      <p className="text-xs text-na">Números agregados, sem nomes, telefones, e-mails ou documentos de credores. Cada geração fica na auditoria. Horário de Brasília.</p>
      <ul className="grid gap-2 md:grid-cols-3">{mine.map((r) => <li key={r.id} className={`border rounded-xl p-3 text-sm ${r.id === kind ? "border-gold/60 bg-surface" : "border-line bg-surface"}`}><b>{r.name}</b><div className="text-xs text-na">{r.desc}</div></li>)}</ul>
      <form method="get" className="bg-surface border border-line rounded-xl p-4 flex flex-wrap gap-3 items-end">
        <label className="text-xs text-na">Relatório<select name="kind" defaultValue={kind} className={`${inp} block`}>{mine.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        <label className="text-xs text-na">De<input type="date" name="de" defaultValue={de} className={`${inp} block`} /></label>
        <label className="text-xs text-na">Até<input type="date" name="ate" defaultValue={ate} className={`${inp} block`} /></label>
        <button className="border border-gold text-gold rounded px-4 py-2 text-xs">Ver na tela</button>
        <button formAction="/api/relatorios" name="fmt" value="pdf" className="bg-gold text-bg rounded px-4 py-2 text-xs font-semibold">Baixar PDF</button>
        <button formAction="/api/relatorios" name="fmt" value="xlsx" className="bg-gold text-bg rounded px-4 py-2 text-xs font-semibold">Baixar Excel</button>
      </form>
      {err && <p role="alert" className="text-crit text-sm">{err}</p>}
      {rep && <div className="space-y-4"><h2 className="text-xl">{rep.title} · {de.split("-").reverse().join("/")} a {ate.split("-").reverse().join("/")}</h2>
        {rep.sections.map((s) => <section key={s.name} className="bg-surface border border-line rounded-xl p-3 overflow-x-auto"><h3 className="text-xs text-gold uppercase tracking-wider mb-2">{s.name}</h3>
          {s.rows.length ? <table className="text-xs w-full"><thead><tr>{s.columns.map((c) => <th key={c} className="text-left text-na pr-4 pb-1">{c}</th>)}</tr></thead><tbody>{s.rows.map((r, i) => <tr key={i} className="border-t border-line">{r.map((v, j) => <td key={j} className="pr-4 py-1">{fmtCell(v)}</td>)}</tr>)}</tbody></table> : <p className="text-xs text-na">Sem dados no período.</p>}</section>)}</div>}
    </div>
  );
}
