import { getContext } from "@/lib/supabase/server";
import { PROVIDERS } from "@/lib/providers";
import { saveIntegration, testIntegration, toggleIntegration } from "./actions";

const label: Record<string, [string, string]> = { connected: ["Conexão testada", "text-ok"], error: ["Erro no teste", "text-crit"], untested: ["Salva, não testada", "text-warn"], none: ["Não configurado", "text-na"] };

export default async function Configuracoes() {
  const { sb, orgId, role } = (await getContext())!;
  const admin = ["master_admin", "admin"].includes(role ?? "");
  const { data } = await sb.rpc("list_integrations", { org: orgId! });
  const by = new Map((data as any[] | null)?.map((i) => [i.provider, i]) ?? []);
  return (
    <div className="space-y-4">
      <h1 className="text-3xl">Configurações · Integrações</h1>
      <p className="text-sm text-na">Credenciais ficam no cofre do Supabase (Vault), nunca no navegador. Cada leitura de credencial e cada teste ficam na auditoria. O teste faz uma chamada real ao fornecedor; só uma integração com teste bem-sucedido pode ser ativada.</p>
      {!admin && <p className="text-warn text-sm">Somente administradores alteram integrações.</p>}
      <div className="grid gap-4 md:grid-cols-2">{PROVIDERS.map((p) => {
        const c: any = by.get(p.id); const st = c ? c.status : "none"; const [txt, cls] = label[st] ?? label.none;
        return <section key={p.id} className="bg-surface border border-line rounded-xl p-5 space-y-3">
          <div className="flex justify-between gap-2"><div><h2 className="text-gold">{p.name}</h2><div className="text-xs text-na">{p.purpose}</div></div>
            <div className="text-right text-xs"><div className={cls}>{txt}</div>{c?.enabled && <div className="text-ok">Ativa</div>}</div></div>
          {c?.last_checked_at && <div className="text-xs text-na">Último teste: {new Date(c.last_checked_at).toLocaleString("pt-BR")}{c.last_error ? ` · ${c.last_error}` : ""}</div>}
          {p.note && <div className="text-xs text-warn">{p.note}</div>}
          {admin && <>
            <form action={saveIntegration.bind(null, p.id)} className="space-y-2">
              {p.fields.map((f) => <input key={f.key} name={f.key} type={f.secret ? "password" : "text"} autoComplete="off" defaultValue={f.secret ? "" : (c?.settings?.[f.key] ?? "")} placeholder={f.secret ? (c?.has_secret ? "•••••••• (salva — preencha só para trocar)" : f.label) : (f.placeholder ?? f.label)} className="w-full bg-bg border border-line rounded p-2 text-sm" />)}
              <button className="border border-gold text-gold rounded px-3 py-1.5 text-xs">Salvar</button>
            </form>
            <div className="flex gap-2">
              {p.test && <form action={testIntegration.bind(null, p.id)}><button disabled={!c?.has_secret} className="border border-line rounded px-3 py-1.5 text-xs disabled:opacity-40">Testar conexão</button></form>}
              {c && <form action={toggleIntegration.bind(null, p.id, !c.enabled)}><button disabled={!c.enabled && st !== "connected"} className="border border-line rounded px-3 py-1.5 text-xs disabled:opacity-40">{c.enabled ? "Desativar" : "Ativar"}</button></form>}
            </div></>}
          <a className="text-gold text-xs" href={p.link} target="_blank" rel="noopener noreferrer">Obter credencial no fornecedor</a>
        </section>;
      })}</div>
    </div>
  );
}
