import Link from "next/link";
import { getContext } from "@/lib/supabase/server";
import { saveDoc, setStatus } from "./actions";
import { ImportForm } from "./importar";

const CATS: [string, string][] = [["roteiro", "Roteiro"], ["faq", "Perguntas frequentes"], ["politica", "Política"], ["objecao", "Objeção"], ["juridico_aprovado", "Texto jurídico aprovado"], ["outro", "Outro"]];
const inp = "bg-bg border border-line rounded p-2 text-sm w-full";
const st: Record<string, [string, string]> = { published: ["Publicado", "text-ok"], draft: ["Rascunho", "text-warn"], archived: ["Arquivado", "text-na"] };

export default async function Conhecimento({ searchParams }: { searchParams: Promise<{ d?: string; erro?: string; ok?: string }> }) {
  const sp = await searchParams; const { sb, orgId, role } = (await getContext())!;
  const canEdit = ["master_admin", "admin", "supervisor", "lawyer"].includes(role ?? "");
  const { data } = await sb.from("kb_documents").select("id,title,category,content,use_in_lara,status,version,updated_at").eq("organization_id", orgId!).order("updated_at", { ascending: false });
  const docs = (data as any[] | null) ?? []; const sel = docs.find((d) => d.id === sp.d);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap justify-between gap-2 items-end"><h1 className="text-3xl">Base de conhecimento</h1><Link href="/conhecimento/pergunte" className="border border-gold text-gold rounded px-4 py-2 text-sm">Pergunte à Lara →</Link></div>
      <p className="text-xs text-na">Só documentos <b>publicados</b> são consultados. Marque “liberado para a Lara” apenas para conteúdo aprovado que ela pode usar ao responder contatos; os demais servem só para a consulta interna. Editar um documento publicado o devolve a rascunho (precisa ser publicado de novo). Não grave dados pessoais de credores aqui.</p>
      {sp.erro && <p role="alert" className="text-crit text-sm">{sp.erro}</p>}{sp.ok && <p className="text-ok text-sm">{sp.ok}</p>}
      <div className="grid gap-4 lg:grid-cols-[1fr_28rem]">
        <ul className="space-y-2">{docs.map((d) => { const [l, cl] = st[d.status]; return (
          <li key={d.id} className="bg-surface border border-line rounded-xl p-3"><div className="flex justify-between gap-2 text-sm"><Link href={`/conhecimento?d=${d.id}`} className="text-gold">{d.title}</Link><span className={`text-xs ${cl}`}>{l} · v{d.version}</span></div>
            <div className="text-xs text-na">{CATS.find((c) => c[0] === d.category)?.[1]}{d.use_in_lara ? " · liberado para a Lara" : " · só consulta interna"}</div>
            <p className="text-xs text-na mt-1 line-clamp-2">{d.content}</p>
            {canEdit && <div className="flex gap-2 mt-2">{d.status !== "published" && <form action={setStatus.bind(null, d.id, "published")}><button className="text-xs border border-ok text-ok rounded px-2 py-1">Publicar</button></form>}{d.status === "published" && <form action={setStatus.bind(null, d.id, "draft")}><button className="text-xs border border-line text-na rounded px-2 py-1">Despublicar</button></form>}{d.status !== "archived" && <form action={setStatus.bind(null, d.id, "archived")}><button className="text-xs border border-line text-na rounded px-2 py-1">Arquivar</button></form>}</div>}</li>); })}
          {!docs.length && <li className="text-sm text-na">Nenhum documento ainda. Cadastre o primeiro ao lado (roteiros, perguntas frequentes, políticas e textos jurídicos aprovados).</li>}</ul>
        {canEdit ? <div className="space-y-4"><ImportForm /><form action={saveDoc} className="bg-surface border border-line rounded-xl p-4 space-y-2 h-fit">
          <h2 className="text-xs text-gold uppercase tracking-wider">{sel ? "Editar documento" : "Novo documento"}</h2>
          {sel && <input type="hidden" name="id" value={sel.id} />}
          <input name="title" required minLength={3} maxLength={200} defaultValue={sel?.title} placeholder="Título" className={inp} />
          <select name="category" defaultValue={sel?.category ?? "faq"} className={inp}>{CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <textarea name="content" required minLength={20} maxLength={20000} rows={14} defaultValue={sel?.content} placeholder="Conteúdo" className={inp} />
          <label className="text-xs text-na flex gap-2 items-center"><input type="checkbox" name="use_in_lara" defaultChecked={sel?.use_in_lara} /> Liberado para a Lara usar nas respostas aos contatos</label>
          <button className="border border-gold text-gold rounded px-4 py-2 text-xs">Salvar como rascunho</button>{sel && <Link href="/conhecimento" className="text-xs text-na ml-3">Novo</Link>}
        </form></div> : <p className="text-xs text-na">Seu perfil consulta a base, mas não edita.</p>}
      </div>
    </div>
  );
}
