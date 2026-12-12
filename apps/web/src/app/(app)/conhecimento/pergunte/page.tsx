import Link from "next/link";
import { getContext } from "@/lib/supabase/server";
import { AskForm } from "./form";

export const maxDuration = 60;

export default async function Pergunte() {
  const { sb, orgId, role } = (await getContext())!;
  if (!["master_admin", "admin", "supervisor", "operator", "lawyer"].includes(role ?? "")) return <p className="text-warn">Seu perfil não tem acesso a esta consulta.</p>;
  const { data } = await sb.rpc("list_integrations", { org: orgId! });
  const ai = (data as any[] | null)?.find((i) => i.provider === "anthropic");
  const { count } = await sb.from("kb_documents").select("id", { count: "exact", head: true }).eq("organization_id", orgId!).eq("status", "published");
  return (
    <div className="space-y-5 max-w-3xl">
      <h1 className="text-3xl">Pergunte à Lara</h1>
      <p className="text-xs text-na">Consulta interna da equipe. A Lara responde só com o que está nos {count ?? 0} documento(s) publicado(s) da <Link href="/conhecimento" className="text-gold">base de conhecimento</Link> e cita as fontes. Se não houver base, ela diz que não encontrou.</p>
      {!ai?.enabled ? <p className="text-warn text-sm">A integração Anthropic não está ativa. Um administrador precisa salvar, testar e ativar a chave em <Link href="/configuracoes" className="text-gold">Configurações</Link>.</p> : <AskForm />}
    </div>
  );
}
