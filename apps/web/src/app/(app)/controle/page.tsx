import { getContext } from "@/lib/supabase/server";
import { setBreaker } from "./actions";

const SWITCHES: [string, string, string][] = [["organization", "all", "Toda a operação (interrupção geral)"], ["channel", "voice", "Canal: ligações"], ["channel", "whatsapp", "Canal: WhatsApp"], ["channel", "email", "Canal: e-mail"], ["provider", "anthropic", "Fornecedor: Anthropic"], ["provider", "uazapi", "Fornecedor: UAZAPI"], ["provider", "cartesia", "Fornecedor: Cartesia"], ["provider", "resend", "Fornecedor: Resend"]];

export default async function Controle() {
  const { sb, orgId, role } = (await getContext())!;
  const o = orgId!; const can = ["master_admin", "admin", "supervisor"].includes(role ?? ""); const admin = ["master_admin", "admin"].includes(role ?? "");
  const cnt = (t: string, f?: (q: any) => any) => { let q = sb.from(t).select("*", { count: "exact", head: true }).eq("organization_id", o); if (f) q = f(q); return q.then((r: any) => r.count ?? 0); };
  const [br, evs, aud, total, comTel, comMail, enrolled, attempts, convs, appts, contratos, restr] = await Promise.all([
    sb.from("circuit_breakers").select("scope,key,state,reason,changed_at").eq("organization_id", o),
    sb.from("circuit_breaker_events").select("scope,key,to_state,reason,created_at").eq("organization_id", o).order("id", { ascending: false }).limit(8),
    sb.from("audit_events").select("id,created_at,action,entity_type,actor_type").eq("organization_id", o).order("id", { ascending: false }).limit(10),
    cnt("contacts"), cnt("contact_phones", (q) => q.eq("valid", true)), cnt("contact_emails", (q) => q.eq("valid", true)),
    cnt("campaign_contacts"), cnt("campaign_attempts"), cnt("conversations"), cnt("appointments", (q) => q.eq("status", "scheduled")),
    cnt("contacts", (q) => q.eq("stage", "contrato_efetivado")), cnt("contact_suppressions"),
  ]);
  const state = new Map((br.data ?? []).map((b) => [`${b.scope}:${b.key}`, b]));
  const steps: [string, number, string][] = [["Pessoas na base", total, ""], ["Telefones válidos", comTel, "estrutura apenas"], ["E-mails válidos", comMail, "estrutura apenas"], ["Em campanhas", enrolled, ""], ["Tentativas realizadas", attempts, ""], ["Conversas", convs, ""], ["Reuniões marcadas", appts, ""], ["Contratos efetivados", contratos, ""], ["Com restrição de contato", restr, "nunca recebem contato"]];
  return (
    <div className="space-y-8">
      <header><div className="text-xs text-gold tracking-[.2em]">CONTROLE OPERACIONAL</div><h1 className="text-3xl">Fluxo de trabalho e chaves de controle</h1>
        <p className="text-sm text-na mt-1">Parar é imediato e pode ser feito por supervisor. Retomar exige administrador e um motivo. Tudo fica na auditoria.</p></header>

      <section><h2 className="text-xs text-gold uppercase tracking-wider mb-3">Do cadastro ao contrato (números reais)</h2>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">{steps.map(([l, v, h]) => <div key={l} className="bg-surface border border-line rounded-xl p-4"><div className="text-xs text-na">{l}</div><div className="text-2xl mt-1">{v}</div>{h && <div className="text-[11px] text-na">{h}</div>}</div>)}</div></section>

      <section><h2 className="text-xs text-gold uppercase tracking-wider mb-3">Chaves de controle</h2>
        <ul className="space-y-2">{SWITCHES.map(([scope, key, name]) => { const s = state.get(`${scope}:${key}`); const open = s?.state === "open"; return (
          <li key={`${scope}:${key}`} className={`bg-surface border rounded-xl p-3 flex flex-wrap items-center gap-3 ${open ? "border-crit/60" : "border-line"}`}>
            <span className={`size-2.5 rounded-full ${open ? "bg-crit" : "bg-ok"}`} /><div className="flex-1 min-w-48"><div className="text-sm">{name}</div>
              <div className="text-xs text-na">{open ? `PARADO: ${s?.reason ?? ""}` : "Liberado"}</div></div>
            {(open ? admin : can) && <form action={setBreaker} className="flex gap-2 items-center">
              <input type="hidden" name="scope" value={scope} /><input type="hidden" name="key" value={key} /><input type="hidden" name="open" value={open ? "0" : "1"} />
              <input name="reason" required minLength={5} placeholder="Motivo" className="bg-bg border border-line rounded p-1.5 text-xs w-52" />
              <button className={`rounded px-3 py-1.5 text-xs border ${open ? "border-ok text-ok" : "border-crit text-crit"}`}>{open ? "Retomar" : "Parar"}</button></form>}
          </li>); })}</ul></section>

      <div className="grid gap-6 md:grid-cols-2">
        <section><h2 className="text-xs text-gold uppercase tracking-wider mb-3">Histórico das chaves</h2>
          <ul className="bg-surface border border-line rounded-xl divide-y divide-line text-sm">{evs.data?.length ? evs.data.map((e, i) => <li key={i} className="p-3"><span className={e.to_state === "open" ? "text-crit" : "text-ok"}>{e.to_state === "open" ? "Parou" : "Retomou"}</span> {e.scope}:{e.key}<div className="text-xs text-na">{new Date(e.created_at).toLocaleString("pt-BR")} · {e.reason}</div></li>) : <li className="p-3 text-na">Sem alterações.</li>}</ul></section>
        <section><h2 className="text-xs text-gold uppercase tracking-wider mb-3">Últimas ações no sistema</h2>
          <ul className="bg-surface border border-line rounded-xl divide-y divide-line text-sm">{aud.data?.length ? aud.data.map((e) => <li key={e.id} className="p-3 flex justify-between gap-3"><span>{e.action}</span><span className="text-xs text-na">{new Date(e.created_at).toLocaleString("pt-BR")}</span></li>) : <li className="p-3 text-na">Nada registrado (visível a supervisor/administrador).</li>}</ul></section>
      </div>
    </div>
  );
}
