import { getContext } from "@/lib/supabase/server";
import { saveBrand } from "./actions";
const F: [string, string, string][] = [["nome_assessoria", "Nome da assessoria", "Ex.: Reis Lobo – DRL"], ["nome_curto", "Nome curto no menu", "Ex.: Lara DRL"], ["whatsapp_oficial", "WhatsApp oficial da empresa", "+55 11 …"], ["parceiro", "Escritório parceiro (passagem)", "Nome do parceiro"], ["dominio", "Domínio próprio (e-mail/site)", "exemplo.com.br"]];
export default async function Identidade({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const sp = await searchParams; const { sb, orgId, role } = (await getContext())!;
  const { data } = await sb.from("organizations").select("brand").eq("id", orgId!).single(); const b = ((data as any)?.brand ?? {}) as Record<string, string>;
  const admin = ["master_admin", "admin"].includes(role ?? "");
  return (<div className="space-y-4 max-w-xl"><h1 className="text-3xl">Identidade da captação</h1>
    {sp.erro && <p role="alert" className="text-crit text-sm">{sp.erro}</p>}{sp.ok && <p className="text-ok text-sm">{sp.ok}</p>}
    <p className="text-xs text-na">Nome, WhatsApp oficial e escritório parceiro usados nas passagens. Os dados ficam só aqui; nada é enviado a terceiros.</p>
    <form action={saveBrand} className="bg-surface border border-line rounded-xl p-5 space-y-3">{F.map(([k, l, ph]) => <label key={k} className="block text-xs text-na">{l}<input name={k} defaultValue={b[k] ?? ""} placeholder={ph} disabled={!admin} className="mt-1 bg-bg border border-line rounded p-2 text-sm w-full text-fg" /></label>)}
      {admin ? <button className="bg-gold text-bg rounded px-4 py-2 text-sm font-semibold">Salvar identidade</button> : <p className="text-xs text-na">Somente administração altera.</p>}</form></div>);
}
