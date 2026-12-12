"use client";
import { useActionState } from "react";
import { createKey, type KeyState } from "./actions";

export function NewKey() {
  const [s, act, pending] = useActionState<KeyState, FormData>(createKey, {});
  return (
    <form action={act} className="space-y-2">
      <div className="flex gap-2"><input name="label" defaultValue="supabase-edge" placeholder="Nome" className="flex-1 bg-bg border border-line rounded p-2 text-sm" /><button disabled={pending} className="border border-gold text-gold rounded px-3 text-xs">Gerar chave</button></div>
      {s.message && <p className="text-xs text-warn">{s.message}</p>}
      {s.key && <code className="block break-all bg-bg border border-gold/40 rounded p-2 text-xs select-all">{s.key}</code>}
    </form>
  );
}
