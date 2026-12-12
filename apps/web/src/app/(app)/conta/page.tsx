import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getContext, supabaseServer } from "@/lib/supabase/server";
import { checkNew } from "@/lib/password";

async function trocar(fd: FormData) {
  "use server";
  const c = await getContext(); if (!c) redirect("/login");
  const jar = await cookies(); const recovery = jar.get("lara_recovery")?.value === "1";
  const current = String(fd.get("current") ?? ""), next = String(fd.get("next") ?? ""), confirm = String(fd.get("confirm") ?? "");
  const bad = checkNew(next, confirm, recovery ? undefined : current);
  if (bad) redirect(`/conta?erro=${encodeURIComponent(bad)}`);
  const sb = await supabaseServer();
  if (!recovery) {   // confirma a senha atual antes de trocar
    const { error } = await sb.auth.signInWithPassword({ email: c.user.email!, password: current });
    if (error) redirect(`/conta?erro=${encodeURIComponent("Senha atual incorreta.")}`);
  }
  const { error } = await sb.auth.updateUser({ password: next });
  if (error) redirect(`/conta?erro=${encodeURIComponent("Não foi possível trocar a senha. Tente de novo.")}`);
  jar.delete("lara_recovery");
  await sb.rpc("log_audit", { org: c.orgId!, p_action: "auth.password_change", p_entity_type: "user", p_entity_id: c.user.id, p_details: { via: recovery ? "recuperação" : "senha atual" } });
  redirect("/conta?ok=1");
}

export default async function Conta({ searchParams }: { searchParams: Promise<{ erro?: string; ok?: string }> }) {
  const sp = await searchParams; const c = (await getContext())!;
  const recovery = (await cookies()).get("lara_recovery")?.value === "1";
  const inp = "w-full bg-bg border border-line rounded-lg p-3 text-sm";
  return (
    <div className="max-w-md space-y-4">
      <h1 className="text-3xl">Minha conta</h1>
      <p className="text-sm text-na">{c.user.email} · perfil {c.role}</p>
      {sp.ok && <p className="text-ok text-sm">Senha alterada.</p>}{sp.erro && <p role="alert" className="text-crit text-sm">{sp.erro}</p>}
      <form action={trocar} className="bg-surface border border-line rounded-xl p-5 space-y-3">
        <h2 className="text-xs text-gold uppercase tracking-wider">Trocar senha</h2>
        {recovery ? <p className="text-xs text-warn">Você chegou por um link de recuperação: não é preciso informar a senha atual.</p> : <input name="current" type="password" required autoComplete="current-password" placeholder="Senha atual" className={inp} />}
        <input name="next" type="password" required minLength={12} autoComplete="new-password" placeholder="Nova senha (mín. 12, letras e números)" className={inp} />
        <input name="confirm" type="password" required minLength={12} autoComplete="new-password" placeholder="Repita a nova senha" className={inp} />
        <button className="bg-gold text-bg font-semibold rounded-lg px-5 py-2 text-sm">Salvar nova senha</button>
      </form>
    </div>
  );
}
