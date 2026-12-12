import { getContext } from "@/lib/supabase/server";
import { addSipLine, addWhatsappLine, testLine, toggleLine } from "./actions";
import { Connect } from "./connect";

const ST: Record<string, [string, string]> = { untested: ["Não testado", "text-na"], connected: ["Conectado", "text-ok"], failed: ["Falhou", "text-crit"] };
const inp = "bg-bg border border-line rounded p-2 text-sm w-full";

export default async function Numeros({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const sp = await searchParams;
  const { sb, orgId, role } = (await getContext())!;
  const isAdmin = ["master_admin", "admin"].includes(role ?? "");
  const { data } = await sb.from("channel_lines").select("id,kind,label,e164,settings,status,enabled,daily_limit,last_checked_at,last_error").eq("organization_id", orgId!).order("created_at");
  const lines = (data as any[] | null) ?? [];
  const { data: gw } = await sb.from("worker_keys").select("last_seen_at").eq("organization_id", orgId!).is("revoked_at", null).like("label", "voice%").order("last_seen_at", { ascending: false, nullsFirst: false }).limit(1);
  const gwLive = !!gw?.[0]?.last_seen_at && Date.now() - +new Date(gw[0].last_seen_at) < 3 * 60_000;
  const wa = lines.filter((l) => l.kind === "whatsapp"), sip = lines.filter((l) => l.kind === "sip");
  const Row = ({ l }: { l: any }) => {
    const [t, c] = ST[l.status];
    return (
      <li className="border border-line rounded-lg p-3 space-y-2">
        <div className="flex flex-wrap justify-between gap-2"><div><span className="text-sm">{l.label}</span> <span className="text-xs text-na">{l.e164}</span></div><span className={`text-xs ${c}`}>{t}{l.enabled ? " · ativa" : " · inativa"}</span></div>
        {l.kind === "sip" && <p className="text-xs text-na">{l.settings.host}:{l.settings.port} · {l.settings.transport?.toUpperCase()} · usuário {l.settings.username} · {l.settings.max_channels} canais</p>}
        {l.kind === "whatsapp" && <p className="text-xs text-na">Limite diário: {l.daily_limit} mensagens · servidor {l.settings.subdomain}.uazapi.com</p>}
        {l.last_error && <p className="text-xs text-crit">{l.last_error}</p>}
        {isAdmin && <div className="flex flex-wrap gap-2 items-start">
          {l.kind === "whatsapp" && <Connect id={l.id} />}
          <form action={testLine.bind(null, l.id)}><button className="border border-line rounded px-3 py-1 text-xs">{l.kind === "sip" ? "Testar registro" : "Testar"}</button></form>
          <form action={toggleLine.bind(null, l.id, !l.enabled)}><button className="border border-line rounded px-3 py-1 text-xs">{l.enabled ? "Desativar" : "Ativar"}</button></form>
        </div>}
        {l.kind === "sip" && l.status === "untested" && <p className="text-[11px] text-warn">Sem teste de registro, a linha não pode ser ativada. O teste é feito pelo gateway de telefonia{gwLive ? "" : " — nenhum gateway conectado agora: o pedido fica na fila até ele ligar"}.</p>}
      </li>
    );
  };
  return (
    <div className="space-y-5">
      <h1 className="text-3xl">Números e SIP</h1>
      <p className="text-xs text-na">Cada número é cadastrado aqui, no sistema. Tokens e senhas ficam no cofre (Vault), nunca são exibidos de novo. Nada é enviado por um número antes de ele ser testado e ativado.</p>
      {sp.erro && <p role="alert" className="text-crit text-sm">{sp.erro}</p>}{sp.ok && <p className="text-ok text-sm">{sp.ok}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="bg-surface border border-line rounded-xl p-4 space-y-3">
          <h2 className="text-xs text-gold uppercase tracking-wider">WhatsApp (UAZAPI) · {wa.length} número(s)</h2>
          <ul className="space-y-2">{wa.map((l) => <Row key={l.id} l={l} />)}{!wa.length && <li className="text-xs text-na">Nenhum número cadastrado.</li>}</ul>
          {isAdmin && <form action={addWhatsappLine} className="space-y-2 border-t border-line pt-3">
            <input name="label" required minLength={2} placeholder="Nome da linha (ex.: WhatsApp 01)" className={inp} />
            <input name="e164" required placeholder="+5511999990000" className={inp} />
            <input name="limit" type="number" defaultValue={60} min={1} max={5000} className={inp} aria-label="Limite diário" />
            <select name="mode" className={inp}><option value="create">Criar instância nova na UAZAPI (usa o admin token salvo)</option><option value="token">Já tenho a instância: informar token</option></select>
            <input name="token" type="password" autoComplete="off" placeholder="Token da instância (só no modo 'já tenho')" className={inp} />
            <button className="bg-gold text-bg rounded px-4 py-2 text-sm font-semibold">Cadastrar número</button></form>}
        </section>
        <section className="bg-surface border border-line rounded-xl p-4 space-y-3">
          <h2 className="text-xs text-gold uppercase tracking-wider">Telefonia SIP · {sip.length} linha(s)</h2>
          <p className={`text-xs ${gwLive ? "text-ok" : "text-warn"}`}>{gwLive ? "Gateway de telefonia conectado." : "Gateway de telefonia não conectado (precisa de um processo sempre ligado; veja apps/voice/README.md). Ligações reais também dependem do motor de chamadas, ainda não implementado."}</p>
          <ul className="space-y-2">{sip.map((l) => <Row key={l.id} l={l} />)}{!sip.length && <li className="text-xs text-na">Nenhuma linha cadastrada.</li>}</ul>
          {isAdmin && <form action={addSipLine} className="grid grid-cols-2 gap-2 border-t border-line pt-3">
            <input name="label" required placeholder="Nome (ex.: SIP 01)" className={`${inp} col-span-2`} />
            <input name="host" required placeholder="Servidor SIP" className={inp} /><input name="port" type="number" defaultValue={5060} className={inp} />
            <input name="username" required placeholder="Usuário SIP" autoComplete="off" className={inp} /><input name="password" type="password" required placeholder="Senha SIP" autoComplete="new-password" className={inp} />
            <select name="transport" className={inp}><option value="udp">UDP</option><option value="tcp">TCP</option><option value="tls">TLS</option></select>
            <input name="max_channels" type="number" defaultValue={5} min={1} className={inp} aria-label="Canais simultâneos" />
            <input name="e164" required placeholder="Número/caller ID +5511…" className={`${inp} col-span-2`} />
            <button className="col-span-2 bg-gold text-bg rounded px-4 py-2 text-sm font-semibold">Cadastrar linha SIP</button></form>}
        </section>
      </div>
    </div>
  );
}
