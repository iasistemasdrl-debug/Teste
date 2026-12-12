import { getContext } from "@/lib/supabase/server";
import { Stat } from "@/components/status";

const count = async (sb: any, table: string, org: string, f?: (q: any) => any) => {
  let q = sb.from(table).select("*", { count: "exact", head: true }).eq("organization_id", org);
  if (f) q = f(q);
  const { count } = await q; return count ?? 0;
};

export default async function Dashboard() {
  const { sb, orgId } = (await getContext())!;
  const o = orgId!;
  const [contatos, restritos, tels, telsInv, campanhas, reunioes, incidentes] = await Promise.all([
    count(sb, "contacts", o), count(sb, "contact_suppressions", o),
    count(sb, "contact_phones", o), count(sb, "contact_phones", o, (q) => q.eq("valid", false)),
    count(sb, "campaigns", o, (q) => q.eq("status", "running")), count(sb, "appointments", o, (q) => q.eq("status", "scheduled")),
    count(sb, "operational_incidents", o, (q) => q.neq("status", "resolved")),
  ]);
  return (
    <div className="space-y-6">
      <h1 className="text-3xl">Dashboard executivo</h1>
      <p className="text-sm text-na">Dados reais do banco. Indicadores de ligações, WhatsApp e e-mail aparecem quando os canais forem integrados e houver operação.</p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Pessoas cadastradas" value={contatos} />
        <Stat label="Pessoas com restrição de contato" value={restritos} />
        <Stat label="Telefones" value={tels} hint={`${telsInv} inválidos`} />
        <Stat label="Campanhas em execução" value={campanhas} />
        <Stat label="Reuniões marcadas" value={reunioes} />
        <Stat label="Incidentes abertos" value={incidentes} />
      </div>
    </div>
  );
}
