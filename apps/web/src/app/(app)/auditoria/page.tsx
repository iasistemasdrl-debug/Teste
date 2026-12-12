import { getContext } from "@/lib/supabase/server";
export default async function Auditoria() {
  const { sb, orgId } = (await getContext())!;
  const { data, error } = await sb.from("audit_events").select("id,created_at,actor_type,actor_id,action,entity_type,result,trace_id").eq("organization_id", orgId!).order("id", { ascending: false }).limit(200);
  return <div className="space-y-4"><h1 className="text-3xl">Auditoria</h1>
    {error ? <p className="text-warn">Sem permissão para ver a auditoria.</p> : !data?.length ? <p className="text-na">Nenhum evento.</p> :
    <table className="w-full text-sm"><thead className="text-na text-left"><tr><th>Quando</th><th>Ator</th><th>Ação</th><th>Entidade</th><th>Resultado</th><th>trace</th></tr></thead>
      <tbody>{data.map((e) => <tr key={e.id} className="border-t border-line"><td>{new Date(e.created_at).toLocaleString("pt-BR")}</td><td>{e.actor_type}</td><td>{e.action}</td><td>{e.entity_type ?? "—"}</td><td>{e.result ?? "—"}</td><td className="font-mono text-xs">{e.trace_id?.slice(0, 8) ?? "—"}</td></tr>)}</tbody></table>}</div>;
}
