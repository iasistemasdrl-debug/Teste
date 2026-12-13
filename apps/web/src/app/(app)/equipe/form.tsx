"use client";
import { useActionState } from "react";
import { createPerson, type CreateState } from "./actions";
const inp = "bg-bg border border-line rounded p-2 text-sm w-full";
export function NewPerson({ roles }: { roles: [string, string][] }) {
  const [s, act, pending] = useActionState<CreateState, FormData>(createPerson, {});
  return (
    <form action={act} className="grid gap-2 sm:grid-cols-2 border-t border-line pt-3">
      <input name="name" required minLength={2} placeholder="Nome" className={inp} /><input name="email" type="email" required placeholder="E-mail de login" className={inp} />
      <select name="role" defaultValue="operator" className={inp}>{roles.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <input name="area" placeholder="Área / especialidade (opcional)" className={inp} />
      <button disabled={pending} className="sm:col-span-2 bg-gold text-bg rounded px-4 py-2 text-sm font-semibold">{pending ? "Criando…" : "Adicionar pessoa"}</button>
      {s.message && <p role="alert" className={`sm:col-span-2 text-sm ${s.ok ? "text-ok" : "text-crit"}`}>{s.message}</p>}
      {s.password && <p className="sm:col-span-2 text-sm">Login: <b>{s.email}</b> · Senha provisória: <code className="bg-bg border border-gold/40 rounded px-2 py-1 select-all">{s.password}</code></p>}
    </form>
  );
}
