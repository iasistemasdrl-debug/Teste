import Link from "next/link";
import { redirect } from "next/navigation";
import { getContext, supabaseServer } from "@/lib/supabase/server";

const groups: [string, [string, string][]][] = [
  ["Implantação", [["/implantacao", "Painel de implantação"], ["/controle", "Controle do fluxo"]]],
  ["Operação", [["/", "Visão geral"], ["/contatos", "Credores"], ["/campanhas", "Campanhas"], ["/atendimento", "Atendimento (fila da vez)"], ["/conversas", "Conversas"], ["/ligacoes", "Ligações"], ["/agenda", "Agenda"], ["/funil", "Funil e passagens"]]],
  ["Canais e Lara", [["/configuracoes", "Integrações"], ["/lara", "Lara: prompt e simulador"], ["/conhecimento", "Base de conhecimento"], ["/conhecimento/pergunte", "Pergunte à Lara"], ["/lara/auditoria", "Auditoria da Lara"], ["/numeros", "Números e SIP"], ["/fila", "Filas e worker"]]],
  ["Proteção", [["/protecao", "Monitoramento e Proteção"], ["/incidentes", "Incidentes"], ["/auditoria", "Auditoria"]]],
  ["Gestão", [["/equipe", "Equipe"], ["/identidade", "Identidade"], ["/custos", "Custos e orçamento"], ["/relatorios", "Relatórios"]]],
];

async function logout() { "use server"; const sb = await supabaseServer(); await sb.auth.signOut(); redirect("/login"); }

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  if (!ctx) redirect("/login");
  const { count: mine } = ctx.orgId ? await ctx.sb.from("conversations").select("id", { count: "exact", head: true }).eq("organization_id", ctx.orgId).eq("assigned_to", ctx.user.id).eq("mode", "human").eq("status", "open") : { count: 0 };
  return (
    <div className="min-h-screen md:flex">
      <aside className="md:w-60 bg-surface border-r border-line p-5 space-y-6 shrink-0">
        <div><div className="text-gold text-xs tracking-[.2em]">REIS LOBO</div><div className="text-2xl">Lara</div><div className="text-xs text-na">{ctx.orgName ?? "Sem organização"}</div></div>
        <nav className="space-y-4">{groups.map(([g, items]) => <div key={g}><div className="px-3 mb-1 text-[10px] tracking-[.15em] text-na uppercase">{g}</div>{items.map(([h, l]) => <Link key={h} href={h} className="flex justify-between rounded-lg px-3 py-2 text-sm hover:bg-surface2 hover:text-gold">{l}{h === "/atendimento" && !!mine && <span className="bg-gold text-bg rounded-full px-2 text-xs font-semibold">{mine}</span>}</Link>)}</div>)}</nav>
        <Link href="/conta" className="block text-xs text-na hover:text-gold">Minha conta e senha</Link>
        <form action={logout}><button className="text-xs text-na hover:text-gold">Sair ({ctx.role ?? "sem perfil"})</button></form>
      </aside>
      <main className="flex-1 p-6 md:p-10 max-w-6xl">{ctx.orgId ? children : <p className="text-warn">Seu usuário ainda não pertence a nenhuma organização. Peça a um administrador.</p>}</main>
    </div>
  );
}
