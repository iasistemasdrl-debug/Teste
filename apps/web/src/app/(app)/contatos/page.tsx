import { getContext } from "@/lib/supabase/server";
export default async function Contatos() {
  const { sb, orgId } = (await getContext())!;
  const { data } = await sb.from("contacts").select("id,full_name,stage,status,created_at").eq("organization_id", orgId!).order("created_at", { ascending: false }).limit(100);
  return <div className="space-y-4"><h1 className="text-3xl">Contatos</h1>
    <a href="/contatos/importar" className="inline-block bg-gold text-bg rounded-lg px-4 py-2 text-sm font-semibold">Importar base</a>
    {data?.length ? <table className="w-full text-sm"><thead className="text-na text-left"><tr><th>Nome</th><th>Etapa</th><th>Situação</th></tr></thead>
      <tbody>{data.map((c) => <tr key={c.id} className="border-t border-line"><td><a className="hover:text-gold" href={`/contatos/${c.id}`}>{c.full_name}</a></td><td>{c.stage}</td><td>{c.status}</td></tr>)}</tbody></table> : <p className="text-na">Nenhum contato cadastrado.</p>}</div>;
}
