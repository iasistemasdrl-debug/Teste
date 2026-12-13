"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { generateBrief } from "./brief";

export function AutoBrief({ conv, need }: { conv: string; need: boolean }) {
  const r = useRouter(); const [msg, setMsg] = useState<string | null>(null); const [pending, start] = useTransition(); const ran = useRef<string>("");
  const run = () => start(async () => { const x = await generateBrief(conv); if (x.error) setMsg(x.error); else { setMsg(null); r.refresh(); } });
  useEffect(() => { if (need && ran.current !== conv) { ran.current = conv; run(); } }, [conv, need]); // eslint-disable-line react-hooks/exhaustive-deps
  return (<div className="text-xs">{pending && <span className="text-na">A Lara está preparando o resumo…</span>}{msg && <span className="text-warn">{msg} </span>}
    <button type="button" onClick={run} disabled={pending} className="text-gold underline ml-1">Atualizar resumo</button></div>);
}

export function Composer({ action, suggestion }: { action: (fd: FormData) => void | Promise<void>; suggestion?: string | null }) {
  const [text, setText] = useState("");
  return (
    <form action={action} className="p-3 border-t border-line space-y-2">
      {suggestion && <div className="text-xs bg-gold/10 border border-gold/40 rounded p-2 space-y-1"><div className="text-gold">Resposta sugerida pela Lara (rascunho: revise antes de enviar)</div><div className="whitespace-pre-wrap text-fg">{suggestion}</div>
        <button type="button" onClick={() => setText(suggestion)} className="border border-gold text-gold rounded px-2 py-1">Usar como rascunho</button></div>}
      <textarea name="body" required maxLength={4000} rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Escreva a resposta ou uma nota interna" className="w-full bg-bg border border-line rounded p-2 text-sm" />
      <div className="flex justify-between items-center"><label className="text-xs text-na flex gap-2"><input type="checkbox" name="internal" />Nota interna (não vai ao contato)</label><button className="bg-gold text-bg rounded px-4 py-1.5 text-sm font-semibold">Enviar</button></div>
    </form>
  );
}
