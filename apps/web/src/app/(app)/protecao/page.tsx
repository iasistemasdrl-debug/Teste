import { revalidatePath } from "next/cache";
import { getContext } from "@/lib/supabase/server";
import { Badge, Card, type Level } from "@/components/status";

async function emergencyStop() {
  "use server";
  const ctx = await getContext();
  if (!ctx?.orgId) return;
  await ctx.sb.rpc("emergency_stop", { org: ctx.orgId, why: "Interrupção geral acionada no painel" });
  revalidatePath("/protecao");
}

export default async function Protecao() {
  const { sb, orgId, role } = (await getContext())!;
  const o = orgId!;
  const [{ data: breakers }, { data: nums }, { data: inc }, { data: last }] = await Promise.all([
    sb.from("circuit_breakers").select("scope,key,state,reason,changed_at").eq("organization_id", o).eq("state", "open"),
    sb.from("phone_numbers").select("status").eq("organization_id", o),
    sb.from("operational_incidents").select("id,severity,description,status,opened_at").eq("organization_id", o).neq("status", "resolved").order("opened_at", { ascending: false }),
    sb.from("alert_history").select("message,sent_at").eq("organization_id", o).order("sent_at", { ascending: false }).limit(1),
  ]);
  const stopped = (breakers ?? []).some((b) => b.scope === "organization");
  const chOpen = (k: string) => stopped || (breakers ?? []).some((b) => b.scope === "channel" && b.key === k);
  const active = (nums ?? []).filter((n) => n.status === "active").length;
  const total = nums?.length ?? 0;
  const crit = (inc ?? []).filter((i) => i.severity === "critical").length;
  const tel: Level = chOpen("voice") ? "crit" : total === 0 ? "na" : active === total ? "ok" : "warn";
  // Sem integração/telemetria real ainda: canais sem fonte de dados ficam cinza, nunca verde simulado.
  const rows: [string, Level, string][] = [
    ["Telefonia", tel, total ? `${active}/${total} números ativos` : "Nenhum número cadastrado"],
    ["WhatsApp", chOpen("whatsapp") ? "crit" : "na", "Integração UAZAPI não configurada"],
    ["E-mail", chOpen("email") ? "crit" : "na", "SPF/DKIM/DMARC ainda não verificados"],
    ["Inteligência artificial", stopped ? "crit" : "na", "Provedor não configurado"],
    ["Banco de dados", "ok", "Respondendo (consulta desta página concluída)"],
    ["Segurança", crit ? "crit" : "ok", `${crit} incidente(s) crítico(s) abertos`],
  ];
  return (
    <div className="space-y-6">
      <header><div className="text-xs text-gold tracking-[.2em]">LARA | PROTECTION CENTER</div><h1 className="text-3xl">Monitoramento e Proteção</h1></header>
      {stopped && <div role="alert" className="border border-crit text-crit rounded-xl p-4">Operação interrompida: novas comunicações externas estão bloqueadas. A retomada exige validação administrativa.</div>}
      <Card title="Monitoramento dos canais">
        <ul className="divide-y divide-line">{rows.map(([n, l, why]) => <li key={n} className="py-3 flex justify-between gap-4"><div><div>{n}</div><div className="text-xs text-na">{why} · fonte: banco Lara</div></div><Badge level={l} /></li>)}</ul>
      </Card>
      <Card title="Incidentes abertos">
        {inc?.length ? <ul className="space-y-2 text-sm">{inc.map((i) => <li key={i.id}>#{i.id} · {i.severity} · {i.description}</li>)}</ul> : <p className="text-sm text-na">Nenhum incidente aberto.</p>}
        <p className="text-xs text-na mt-3">Último alerta: {last?.[0] ? `${last[0].message}` : "nenhum registrado"}</p>
      </Card>
      {["master_admin", "admin"].includes(role ?? "") && (
        <form action={emergencyStop}><button className="w-full border border-crit text-crit rounded-xl p-4 hover:bg-crit/10">Interrupção geral da operação</button></form>
      )}
    </div>
  );
}
