import { getContext } from "@/lib/supabase/server";
export default async function Incidentes() {
  const { sb, orgId } = (await getContext())!;
  const { data } = await sb.from("operational_incidents").select("*").eq("organization_id", orgId!).order("opened_at", { ascending: false }).limit(100);
  return <div className="space-y-4"><h1 className="text-3xl">Central de incidentes</h1>
    {data?.length ? <table className="w-full text-sm"><thead className="text-na text-left"><tr><th>#</th><th>Abertura</th><th>Gravidade</th><th>Canal</th><th>Descrição</th><th>Situação</th></tr></thead>
      <tbody>{data.map((i) => <tr key={i.id} className="border-t border-line"><td>{i.id}</td><td>{new Date(i.opened_at).toLocaleString("pt-BR")}</td><td>{i.severity}</td><td>{i.channel ?? "—"}</td><td>{i.description}</td><td>{i.status}</td></tr>)}</tbody></table>
      : <p className="text-na">Nenhum incidente registrado.</p>}</div>;
}
