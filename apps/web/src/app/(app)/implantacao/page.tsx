import Link from "next/link";
import { getContext } from "@/lib/supabase/server";
import { FLOW, MODULES, type ModStatus } from "@/lib/rollout";
import { PROVIDERS } from "@/lib/providers";

type Lvl = "ok" | "warn" | "crit" | "na";
const dot: Record<Lvl, string> = { ok: "bg-ok", warn: "bg-warn", crit: "bg-crit", na: "bg-na" };
const txt: Record<Lvl, string> = { ok: "Pronto", warn: "Em andamento", crit: "Com erro", na: "Aguardando" };
const modLvl: Record<ModStatus, Lvl> = { pronto: "ok", parcial: "warn", pendente: "na" };
const ring = (pct: number) => ({ background: `conic-gradient(var(--color-gold) ${pct * 3.6}deg, #2e2b27 0)` });

export default async function Implantacao() {
  const { sb, orgId } = (await getContext())!;
  const [{ data: ints }, { count: contatos }, { data: breakers }] = await Promise.all([
    sb.rpc("list_integrations", { org: orgId! }),
    sb.from("contacts").select("*", { count: "exact", head: true }).eq("organization_id", orgId!),
    sb.from("circuit_breakers").select("scope,key").eq("organization_id", orgId!).eq("state", "open"),
  ]);
  const I = new Map<string, any>((ints as any[] | null)?.map((i) => [i.provider, i]) ?? []);
  const intLvl = (id: string): Lvl => { const s = I.get(id)?.status; return s === "connected" ? "ok" : s === "error" ? "crit" : s === "untested" ? "warn" : "na"; };
  const modById = new Map(MODULES.map((m) => [m.id, m]));

  const nodeLvl = (needs: string): Lvl => {
    if (needs === "dados") return (contatos ?? 0) > 0 ? "ok" : "na";
    if (needs.startsWith("modulo:")) return modLvl[modById.get(needs.slice(7))?.status ?? "pendente"];
    const ids = needs.slice(4).split(",");
    const l = ids.map(intLvl);
    return l.includes("crit") ? "crit" : l.every((x) => x === "ok") ? "ok" : l.some((x) => x !== "na") ? "warn" : "na";
  };

  // Progresso: módulo pronto = 1, parcial = 0,5; integração testada conta como 1
  const modScore = MODULES.reduce((a, m) => a + (m.status === "pronto" ? 1 : m.status === "parcial" ? 0.5 : 0), 0);
  const intScore = PROVIDERS.filter((p) => intLvl(p.id) === "ok").length;
  const total = MODULES.length + PROVIDERS.length;
  const pct = Math.round(((modScore + intScore) / total) * 100);
  const stopped = (breakers ?? []).some((b) => b.scope === "organization");

  const blockers: [string, string, string][] = [];
  PROVIDERS.forEach((p) => { if (intLvl(p.id) !== "ok") blockers.push([p.name, I.get(p.id) ? (I.get(p.id).status === "error" ? "Teste falhou: revisar credencial" : "Credencial salva, falta testar") : "Falta credencial", "/configuracoes"]); });
  if (!(contatos ?? 0)) blockers.push(["Base de credores", "Nenhuma base importada", "/contatos/importar"]);

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-center gap-6">
        <div className="size-28 rounded-full grid place-items-center" style={ring(pct)}><div className="size-[88px] rounded-full bg-bg grid place-items-center"><div className="text-center"><div className="text-2xl leading-none">{pct}%</div><div className="text-[10px] text-na mt-1">implantado</div></div></div></div>
        <div><div className="text-xs text-gold tracking-[.2em]">IMPLANTAÇÃO</div><h1 className="text-3xl">Painel de implantação da Lara</h1>
          <p className="text-sm text-na max-w-xl mt-1">Estado real de cada ferramenta e módulo. Integrações vêm do teste de conexão; módulos refletem o que foi construído e testado. O percentual não mede prontidão para operar campanhas reais.</p>
          {stopped && <p className="text-crit text-sm mt-2">Operação interrompida (interrupção geral ativa).</p>}</div>
      </header>

      <section><h2 className="text-xs text-gold uppercase tracking-wider mb-3">Mapa de interligação</h2>
        <div className="bg-surface border border-line rounded-xl p-5 overflow-x-auto">
          <div className="flex items-stretch gap-2 min-w-max">
            {FLOW.map((n, i) => { const l = nodeLvl(n.needs); return <div key={n.id} className="flex items-center gap-2">
              <div className={`w-36 rounded-lg border p-3 ${l === "ok" ? "border-ok/60" : l === "crit" ? "border-crit/60" : l === "warn" ? "border-warn/50" : "border-line"} bg-bg`}>
                <div className="flex items-center gap-2 text-sm"><span className={`size-2 rounded-full ${dot[l]}`} />{n.label}</div><div className="text-[11px] text-na mt-1">{txt[l]}</div></div>
              {i < FLOW.length - 1 && <span className="text-gold/60">→</span>}</div>; })}
          </div>
          <p className="text-xs text-na mt-3">Verde só quando o que o nó exige está realmente pronto (integração com teste real, módulo concluído ou dados existentes).</p>
        </div></section>

      <section><h2 className="text-xs text-gold uppercase tracking-wider mb-3">Ferramentas contratadas · {intScore}/{PROVIDERS.length} com conexão testada</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{PROVIDERS.map((p) => { const l = intLvl(p.id); const c = I.get(p.id); return (
          <Link key={p.id} href="/configuracoes" className="bg-surface border border-line rounded-xl p-4 hover:border-gold/50">
            <div className="flex items-center justify-between"><span className="text-sm">{p.name}</span><span className={`size-2.5 rounded-full ${dot[l]}`} /></div>
            <div className="text-[11px] text-na mt-1">{p.purpose}</div>
            <div className="text-xs mt-2">{l === "ok" ? "Conexão testada" : l === "crit" ? "Teste falhou" : l === "warn" ? "Salva, não testada" : p.test ? "Sem credencial" : "Validação via worker"}{c?.enabled ? " · ativa" : ""}</div>
          </Link>); })}</div></section>

      {[1, 2, 3].map((ph) => (
        <section key={ph}><h2 className="text-xs text-gold uppercase tracking-wider mb-3">Fase {ph} · {["Fundação e controle", "Base e campanhas", "Canais e inteligência"][ph - 1]}</h2>
          <div className="grid gap-3 md:grid-cols-2">{MODULES.filter((m) => m.phase === ph).map((m) => { const l = modLvl[m.status]; const card = (
            <div className="bg-surface border border-line rounded-xl p-4 h-full"><div className="flex items-center justify-between gap-2"><span>{m.name}</span>
              <span className="flex items-center gap-2 text-xs"><span className={`size-2 rounded-full ${dot[l]}`} />{m.status === "pronto" ? "Pronto" : m.status === "parcial" ? "Parcial" : "Pendente"}</span></div>
              <p className="text-xs text-na mt-1">{m.note}</p></div>); return m.href ? <Link key={m.id} href={m.href}>{card}</Link> : <div key={m.id}>{card}</div>; })}</div></section>))}

      <section><h2 className="text-xs text-gold uppercase tracking-wider mb-3">O que está travando agora ({blockers.length})</h2>
        <ul className="bg-surface border border-line rounded-xl divide-y divide-line">{blockers.map(([a, b, h]) => <li key={a}><Link href={h} className="flex justify-between gap-4 p-3 text-sm hover:bg-surface2"><span>{a}</span><span className="text-na text-xs">{b}</span></Link></li>)}
          {!blockers.length && <li className="p-3 text-sm text-ok">Nenhum bloqueio de configuração.</li>}</ul>
        <p className="text-xs text-na mt-2">Pendências externas ao sistema: domínio da assessoria com DNS no Resend, validação jurídica da base, contratação/credenciais da telefonia.</p></section>
    </div>
  );
}
