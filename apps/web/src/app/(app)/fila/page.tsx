import { getContext } from "@/lib/supabase/server";
import { NewKey } from "./keys";
import { NewWebhook } from "./webhooks";
import { revokeKey, revokeWebhook } from "./actions";

const ST: Record<string, string> = { queued: "text-warn", leased: "text-gold", done: "text-ok", dead: "text-crit", blocked: "text-crit", cancelled: "text-na" };
const ago = (d: string | null) => { if (!d) return null; const s = Math.max(0, (Date.now() - new Date(d).getTime()) / 1000); return s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`; };

export default async function Fila() {
  const { sb, orgId, role } = (await getContext())!;
  const admin = ["master_admin", "admin"].includes(role ?? "");
  const [{ data: jobs }, { data: keys }, { data: whs }] = await Promise.all([
    sb.from("jobs").select("id,queue,kind,status,attempts,max_attempts,run_at,last_error,created_at,finished_at").eq("organization_id", orgId!).order("created_at", { ascending: false }).limit(60),
    sb.from("worker_keys").select("id,label,last_seen_at,revoked_at,last_info,created_at").eq("organization_id", orgId!).order("created_at", { ascending: false }),
    sb.from("webhook_tokens").select("id,provider,last_used_at,revoked_at,created_at").eq("organization_id", orgId!).order("created_at", { ascending: false }),
  ]);
  const js = (jobs as any[] | null) ?? [], ks = (keys as any[] | null) ?? [];
  const count = (s: string) => js.filter((j) => j.status === s).length;
  const live = ks.find((k) => !k.revoked_at && k.last_seen_at && Date.now() - new Date(k.last_seen_at).getTime() < (k.last_info?.runtime === "supabase-edge" ? 7 * 60_000 : 60_000));
  return (
    <div className="space-y-5">
      <h1 className="text-3xl">Filas e worker</h1>
      <p className={`text-sm ${live ? "text-ok" : "text-warn"}`}>{live ? `Worker ativo${live.last_info?.runtime === "supabase-edge" ? " (Supabase Edge Function)" : ""} (último sinal há ${ago(live.last_seen_at)}).` : "Nenhum worker conectado. As mensagens ficam na fila e nada é enviado até o worker rodar (gere a chave 'supabase-edge' abaixo e cadastre-a nos segredos da função)."}</p>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">{[["queued", "Na fila"], ["leased", "Em envio"], ["done", "Concluídos"], ["dead", "Falhas (DLQ)"], ["blocked", "Bloqueados"]].map(([k, l]) => <div key={k} className="bg-surface border border-line rounded-xl p-3"><div className={`text-2xl ${ST[k]}`}>{count(k)}</div><div className="text-xs text-na">{l}</div></div>)}</div>
      <section className="bg-surface border border-line rounded-xl p-4 space-y-3">
        <h2 className="text-xs text-gold uppercase tracking-wider">Chaves do worker</h2>
        <ul className="text-sm space-y-1">{ks.map((k) => <li key={k.id} className="flex justify-between"><span>{k.label}{k.revoked_at ? " (revogada)" : ""} <span className="text-xs text-na">· visto {ago(k.last_seen_at) ? `há ${ago(k.last_seen_at)}` : "nunca"}</span></span>{admin && !k.revoked_at && <form action={revokeKey.bind(null, k.id)}><button className="text-xs text-crit">revogar</button></form>}</li>)}{!ks.length && <li className="text-xs text-na">Nenhuma chave.</li>}</ul>
        {admin && <NewKey />}
      </section>
      <section className="bg-surface border border-line rounded-xl p-4 space-y-3">
        <h2 className="text-xs text-gold uppercase tracking-wider">Webhooks de entrada</h2>
        <p className="text-xs text-na">Cadastre a URL gerada no painel do Resend (eventos entregue, rejeitado, reclamação) e da UAZAPI (mensagens e status). Cada URL tem um token próprio, guardado só como hash.</p>
        <ul className="text-sm space-y-1">{((whs as any[] | null) ?? []).map((w) => <li key={w.id} className="flex justify-between"><span>{w.provider}{w.revoked_at ? " (revogado)" : ""} <span className="text-xs text-na">· último uso {ago(w.last_used_at) ? `há ${ago(w.last_used_at)}` : "nunca"}</span></span>{admin && !w.revoked_at && <form action={revokeWebhook.bind(null, w.id)}><button className="text-xs text-crit">revogar</button></form>}</li>)}</ul>
        {admin && <div className="flex flex-wrap gap-4"><NewWebhook provider="resend" /><NewWebhook provider="uazapi" /></div>}
      </section>
      <section className="bg-surface border border-line rounded-xl p-4 overflow-x-auto">
        <h2 className="text-xs text-gold uppercase tracking-wider mb-2">Últimos jobs</h2>
        <table className="w-full text-xs"><thead className="text-na text-left"><tr><th>Canal</th><th>Tipo</th><th>Status</th><th>Tentativas</th><th>Detalhe</th><th>Criado há</th></tr></thead>
          <tbody>{js.map((j) => <tr key={j.id} className="border-t border-line"><td>{j.queue}</td><td>{j.kind}</td><td className={ST[j.status]}>{j.status}</td><td>{j.attempts}/{j.max_attempts}</td><td className="text-na max-w-xs truncate">{j.last_error ?? ""}</td><td>{ago(j.created_at)}</td></tr>)}{!js.length && <tr><td colSpan={6} className="text-na py-2">Sem jobs.</td></tr>}</tbody></table>
      </section>
    </div>
  );
}
