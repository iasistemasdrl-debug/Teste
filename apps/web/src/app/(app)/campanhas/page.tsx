import { getContext } from "@/lib/supabase/server";
import { createCampaign, enroll, setStatus } from "./actions";

const ST: Record<string, [string, string]> = { draft: ["Rascunho", "text-na"], running: ["Em execução", "text-ok"], paused: ["Pausada", "text-warn"], suspended: ["Suspensa (proteção)", "text-crit"], ended: ["Encerrada", "text-na"] };
const CH: Record<string, string> = { voice: "Ligações", whatsapp: "WhatsApp", email: "E-mail" };

export default async function Campanhas() {
  const { sb, orgId, role } = (await getContext())!;
  const can = ["master_admin", "admin", "supervisor"].includes(role ?? "");
  const { data: camps } = await sb.from("campaigns").select("id,name,status,channels,max_attempts,window_start,window_end,created_at").eq("organization_id", orgId!).order("created_at", { ascending: false });
  const counts = new Map<string, number>();
  for (const c of camps ?? []) { const { count } = await sb.from("campaign_contacts").select("*", { count: "exact", head: true }).eq("campaign_id", c.id); counts.set(c.id, count ?? 0); }
  return (
    <div className="space-y-6">
      <h1 className="text-3xl">Campanhas</h1>
      <p className="text-sm text-na">Uma campanha só entra em execução com todas as integrações dos seus canais ativas (testadas) e sem chave de controle parada. Campanhas suspensas pela proteção não retomam sozinhas. O envio em si depende do worker, ainda não implementado.</p>
      {can && <form action={createCampaign} className="bg-surface border border-line rounded-xl p-5 space-y-3">
        <h2 className="text-xs text-gold uppercase tracking-wider">Nova campanha</h2>
        <input name="name" required minLength={3} placeholder="Nome da campanha" className="w-full bg-bg border border-line rounded p-2 text-sm" />
        <div className="flex flex-wrap gap-4 text-sm">{Object.entries(CH).map(([k, l]) => <label key={k} className="flex gap-2"><input type="checkbox" name="channels" value={k} />{l}</label>)}</div>
        <div className="flex flex-wrap gap-3 text-sm items-center"><label>Tentativas máx. <input name="attempts" type="number" min={1} max={3} defaultValue={3} className="w-16 bg-bg border border-line rounded p-1" /></label>
          <label>Das <input name="start" type="time" defaultValue="09:00" className="bg-bg border border-line rounded p-1" /></label><label>às <input name="end" type="time" defaultValue="20:00" className="bg-bg border border-line rounded p-1" /></label>
          <button className="bg-gold text-bg rounded px-4 py-1.5 font-semibold">Criar</button></div></form>}
      <ul className="space-y-3">{camps?.length ? camps.map((c) => { const [l, cls] = ST[c.status] ?? ST.draft; return (
        <li key={c.id} className="bg-surface border border-line rounded-xl p-4 space-y-2">
          <div className="flex flex-wrap justify-between gap-2"><div><div>{c.name}</div><div className="text-xs text-na">{c.channels.map((x: string) => CH[x]).join(" · ")} · até {c.max_attempts} tentativas · {String(c.window_start).slice(0, 5)}–{String(c.window_end).slice(0, 5)} · {counts.get(c.id)} pessoas no público</div></div><div className={`text-sm ${cls}`}>{l}</div></div>
          {can && c.status !== "ended" && <div className="flex flex-wrap gap-2">
            <form action={enroll.bind(null, c.id)}><button className="border border-line rounded px-3 py-1 text-xs">Selecionar público elegível</button></form>
            {c.status !== "running" && c.status !== "suspended" && <form action={setStatus.bind(null, c.id, "running")}><button className="border border-ok text-ok rounded px-3 py-1 text-xs">Ativar</button></form>}
            {c.status === "running" && <form action={setStatus.bind(null, c.id, "paused")}><button className="border border-warn text-warn rounded px-3 py-1 text-xs">Pausar</button></form>}
            {c.status === "paused" && <form action={setStatus.bind(null, c.id, "running")}><button className="border border-ok text-ok rounded px-3 py-1 text-xs">Retomar</button></form>}
            <form action={setStatus.bind(null, c.id, "ended")}><button className="border border-crit text-crit rounded px-3 py-1 text-xs">Encerrar</button></form></div>}
        </li>); }) : <li className="text-na">Nenhuma campanha criada.</li>}</ul>
    </div>
  );
}
