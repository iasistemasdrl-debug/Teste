"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

const inp = "bg-bg border border-line rounded p-2 text-sm w-full";
export function ImportForm() {
  const r = useRouter(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      const res = await fetch("/api/conhecimento/importar", { method: "POST", body: new FormData(e.currentTarget) });
      const j = await res.json().catch(() => ({}));
      if (res.ok) { setMsg({ ok: true, t: `${j.drafts} rascunho(s) criado(s) (${j.chars} caracteres${j.pages ? `, ${j.pages} páginas` : ""}). Revise na lista e publique.` }); (e.target as HTMLFormElement).reset(); r.refresh(); }
      else setMsg({ ok: false, t: j.error ?? "Falha na importação." });
    } catch { setMsg({ ok: false, t: "Falha de conexão." }); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="bg-surface border border-line rounded-xl p-4 space-y-2 h-fit">
      <h2 className="text-xs text-gold uppercase tracking-wider">Importar PDF ou Word (DOCX)</h2>
      <input type="file" name="file" required accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className={inp} />
      <input name="title" placeholder="Título (opcional: usa o nome do arquivo)" maxLength={150} className={inp} />
      <select name="category" defaultValue="outro" className={inp}><option value="roteiro">Roteiro</option><option value="faq">Perguntas frequentes</option><option value="politica">Política</option><option value="objecao">Objeção</option><option value="juridico_aprovado">Texto jurídico aprovado</option><option value="outro">Outro</option></select>
      <label className="text-xs text-na flex gap-2 items-center"><input type="checkbox" name="use_in_lara" /> Liberar para a Lara (só vale depois de publicado)</label>
      <button disabled={busy} className="border border-gold text-gold rounded px-4 py-2 text-xs disabled:opacity-50">{busy ? "Lendo arquivo…" : "Importar como rascunho"}</button>
      <p className="text-[11px] text-na">Até 4 MB. Só o texto é guardado (o arquivo não). PDF escaneado não funciona (sem OCR). Tabelas e imagens são ignoradas. O resultado vira rascunho: confira antes de publicar.</p>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-xs ${msg.ok ? "text-ok" : "text-crit"}`}>{msg.t}</p>}
    </form>
  );
}
