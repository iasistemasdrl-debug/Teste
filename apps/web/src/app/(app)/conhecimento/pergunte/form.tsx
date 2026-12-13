"use client";
import { useActionState } from "react";
import { ask, type AskState } from "./actions";

export function AskForm() {
  const [s, act, pending] = useActionState<AskState, FormData>(ask, {});
  return (
    <div className="space-y-3">
      <form action={act} className="space-y-2">
        <select name="mode" defaultValue={s.mode ?? "base"} className="bg-bg border border-line rounded p-2 text-sm"><option value="base">Consultar a base de conhecimento</option><option value="abordagem">Apoio de abordagem (plano para ligar/escrever)</option></select>
        <textarea name="q" required minLength={5} maxLength={1200} rows={3} defaultValue={s.q} placeholder="Ex.: Como respondo quando o credor pergunta se o escritório cobra algo antecipado?" className="bg-bg border border-line rounded p-2 text-sm w-full" />
        <button disabled={pending} className="border border-gold text-gold rounded px-4 py-2 text-xs disabled:opacity-50">{pending ? "Consultando…" : "Perguntar"}</button>
        <span className="text-[11px] text-na ml-3">Não digite CPF, telefone ou dados pessoais de credores.</span>
      </form>
      {s.error && <p role="alert" className="text-crit text-sm">{s.error}</p>}
      {s.warn && <p role="alert" className="text-warn text-sm">{s.warn}</p>}
      {s.answer && <div className="bg-surface border border-line rounded-xl p-4 space-y-2"><p className="text-sm whitespace-pre-wrap">{s.answer}</p>{!!s.sources?.length && <p className="text-xs text-na">Fontes: {s.sources.map((x) => `[${x.n}] ${x.title}`).join(" · ")}</p>}<p className="text-[11px] text-na">{s.mode === "abordagem" ? "Sugestão gerada por IA para apoio interno; não é script aprovado. Nunca prometa valores ou prazos." : "Resposta gerada por IA a partir dos documentos publicados."} Confirme com o responsável em caso de dúvida jurídica.</p></div>}
    </div>
  );
}
