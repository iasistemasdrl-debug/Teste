import { getContext } from "@/lib/supabase/server";
import { addCost, setBudget } from "./actions";

const KIND: Record<string, string> = { contracted: "Contratado", estimated: "Estimado", actual: "Efetivo" };
const fmt = (c: number, cur: string) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: cur });

export default async function Custos() {
  const { sb, orgId, role } = (await getContext())!;
  const can = ["master_admin", "admin", "finance"].includes(role ?? "");
  const [{ data: ev }, { data: sets }] = await Promise.all([
    sb.from("cost_events").select("id,provider,kind,amount_cents,currency,occurred_at").eq("organization_id", orgId!).order("occurred_at", { ascending: false }).limit(500),
    sb.from("system_settings").select("key,value").eq("organization_id", orgId!).like("key", "budget_%"),
  ]);
  const budget = new Map((sets ?? []).map((s: any) => [s.key.replace("budget_", ""), s.value.cents as number]));
  const sum = new Map<string, number>(); const byProv = new Map<string, number>();
  (ev ?? []).forEach((e) => { sum.set(`${e.currency}:${e.kind}`, (sum.get(`${e.currency}:${e.kind}`) ?? 0) + Number(e.amount_cents)); if (e.kind === "actual") byProv.set(`${e.provider}|${e.currency}`, (byProv.get(`${e.provider}|${e.currency}`) ?? 0) + Number(e.amount_cents)); });
  return (
    <div className="space-y-8">
      <header><div className="text-xs text-gold tracking-[.2em]">CONTROLE FINANCEIRO</div><h1 className="text-3xl">Custos e orçamento</h1>
        <p className="text-sm text-na mt-1">Contratado, estimado e efetivo ficam separados e por moeda (sem conversão automática). Nenhum valor é preenchido sozinho: tudo vem de lançamentos. A leitura automática dos fornecedores ainda não existe.</p></header>
      <div className="grid gap-4 md:grid-cols-2">{(["BRL", "USD"] as const).map((cur) => { const b = budget.get(cur); const a = sum.get(`${cur}:actual`) ?? 0; const pct = b ? Math.round((a / b) * 100) : null; return (
        <section key={cur} className="bg-surface border border-line rounded-xl p-5 space-y-3"><h2 className="text-gold">{cur === "BRL" ? "Reais (R$)" : "Dólares (US$)"}</h2>
          <dl className="grid grid-cols-3 gap-2 text-sm">{(["contracted", "estimated", "actual"] as const).map((k) => <div key={k}><dt className="text-xs text-na">{KIND[k]}</dt><dd>{fmt(sum.get(`${cur}:${k}`) ?? 0, cur)}</dd></div>)}</dl>
          <div><div className="flex justify-between text-xs text-na"><span>Orçamento {b ? fmt(b, cur) : "não definido"}</span><span>{pct !== null ? `${pct}% consumido (efetivo)` : ""}</span></div>
            <div className="h-2 bg-line rounded mt-1 overflow-hidden"><i className={`block h-full ${pct !== null && pct >= 100 ? "bg-crit" : pct !== null && pct >= 80 ? "bg-warn" : "bg-gold"}`} style={{ width: `${Math.min(pct ?? 0, 100)}%` }} /></div>
            {pct !== null && pct >= 80 && <p className="text-xs text-warn mt-1">Alerta: {pct >= 100 ? "orçamento esgotado" : "80% do orçamento atingido"}.</p>}</div>
          {can && <form action={setBudget} className="flex gap-2"><input type="hidden" name="currency" value={cur} /><input name="amount" type="number" step="0.01" min="1" required placeholder="Definir orçamento" className="bg-bg border border-line rounded p-1.5 text-xs flex-1" /><button className="border border-gold text-gold rounded px-3 text-xs">Salvar</button></form>}
        </section>); })}</div>
      {can && <section className="bg-surface border border-line rounded-xl p-5"><h2 className="text-xs text-gold uppercase tracking-wider mb-3">Lançar custo</h2>
        <form action={addCost} className="flex flex-wrap gap-2"><input name="provider" required placeholder="Fornecedor (ex.: Cartesia)" className="bg-bg border border-line rounded p-2 text-sm" />
          <select name="kind" className="bg-bg border border-line rounded p-2 text-sm">{Object.entries(KIND).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <input name="amount" type="number" step="0.01" min="0.01" required placeholder="Valor" className="bg-bg border border-line rounded p-2 text-sm w-32" />
          <select name="currency" className="bg-bg border border-line rounded p-2 text-sm"><option>BRL</option><option>USD</option></select><button className="bg-gold text-bg rounded px-4 text-sm font-semibold">Lançar</button></form></section>}
      <section><h2 className="text-xs text-gold uppercase tracking-wider mb-3">Consumo efetivo por fornecedor</h2>
        <ul className="bg-surface border border-line rounded-xl divide-y divide-line text-sm">{byProv.size ? [...byProv].map(([k, v]) => { const [p, c] = k.split("|"); return <li key={k} className="p-3 flex justify-between"><span>{p}</span><span>{fmt(v, c)}</span></li>; }) : <li className="p-3 text-na">Sem lançamentos efetivos.</li>}</ul></section>
    </div>
  );
}
