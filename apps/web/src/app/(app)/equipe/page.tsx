import { getContext } from "@/lib/supabase/server";
import { savePerson, sendReset } from "./actions";
import { NewPerson } from "./form";

const ROLES: [string, string][] = [["master_admin", "Administrador principal"], ["admin", "Administrador"], ["supervisor", "Gestor / supervisão"], ["operator", "Atendente"], ["lawyer", "Jurídico"], ["finance", "Financeiro"], ["viewer", "Somente leitura"]];
const inp = "bg-bg border border-line rounded p-1.5 text-xs w-full";

export default async function Equipe({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const sp = await searchParams;
  const { sb, orgId, role } = (await getContext())!;
  const isAdmin = ["master_admin", "admin"].includes(role ?? "");
  const { data, error } = await sb.rpc("team_list", { org: orgId! });
  if (error) return <div className="space-y-3"><h1 className="text-3xl">Equipe</h1><p className="text-na text-sm">Somente administração e supervisão veem a equipe.</p></div>;
  const list = data as any[];
  return (
    <div className="space-y-5">
      <h1 className="text-3xl">Equipe: pessoas e responsabilidades</h1>
      {sp.erro && <p role="alert" className="text-crit text-sm">{sp.erro}</p>}{sp.ok && <p className="text-ok text-sm">{sp.ok}</p>}
      <p className="text-xs text-na">Perfis: administração configura tudo; gestão acompanha campanhas e indicadores; atendente trabalha só nos casos atribuídos a ela. Para entrar na fila da vez, use a tela Atendimento.</p>
      <ul className="space-y-2">{list.map((p) => (
        <li key={p.user_id} className="bg-surface border border-line rounded-xl p-4">
          <form action={savePerson.bind(null, p.user_id)} className="grid gap-2 sm:grid-cols-6 items-end">
            <label className="sm:col-span-2 text-[11px] text-na">Nome<input name="name" defaultValue={p.full_name} disabled={!isAdmin} className={inp} /></label>
            <label className="text-[11px] text-na">Perfil<select name="role" defaultValue={p.role} disabled={!isAdmin} className={inp}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className="text-[11px] text-na">Área<input name="area" defaultValue={p.area ?? ""} disabled={!isAdmin} className={inp} /></label>
            <label className="text-[11px] text-na">Agenda Google (e-mail)<input name="calendar" defaultValue={p.calendar_email ?? ""} disabled={!isAdmin} className={inp} /></label>
            <label className="text-[11px] text-na">Responsabilidade<input name="resp" defaultValue={p.responsibility ?? ""} disabled={!isAdmin} className={inp} /></label>
            <div className="sm:col-span-6 flex flex-wrap items-center justify-between gap-2 text-xs"><span className="text-na">{p.email} · {p.in_queue ? (p.available ? "na fila: disponível" : "na fila: pausa") : "fora da fila"} · último acesso {p.last_sign_in_at ? new Date(p.last_sign_in_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "nunca"}</span>
              {isAdmin && <span className="flex items-center gap-3"><label className="flex gap-1 items-center"><input type="checkbox" name="active" defaultChecked={p.active} />Ativa</label><button className="border border-gold text-gold rounded px-3 py-1">Salvar</button></span>}</div>
          </form>
          {isAdmin && <form action={sendReset.bind(null, p.email)} className="mt-1"><button className="text-[11px] text-na underline">Enviar link para definir nova senha</button></form>}
        </li>))}</ul>
      {isAdmin && <section className="bg-surface border border-line rounded-xl p-5 space-y-2"><h2 className="text-xs text-gold uppercase tracking-wider">Adicionar pessoa</h2><NewPerson roles={ROLES} /></section>}
    </div>
  );
}
