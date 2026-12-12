import { getContext } from "@/lib/supabase/server";
import Board from "./board";

export default async function Funil() {
  const { sb, orgId } = (await getContext())!;
  const [{ data: stages }, { data: contacts }] = await Promise.all([
    sb.from("pipeline_stages").select("key,name,position").eq("organization_id", orgId!).order("position"),
    sb.from("contacts").select("id,full_name,stage").eq("organization_id", orgId!).order("updated_at", { ascending: false }).limit(500),
  ]);
  return <div className="space-y-4"><h1 className="text-3xl">Funil e passagens</h1>
    <p className="text-sm text-na">Arraste os cartões entre etapas. Cada movimentação fica registrada na auditoria. Mostrando até 500 contatos mais recentes.</p>
    <Board stages={stages ?? []} contacts={contacts ?? []} /></div>;
}
