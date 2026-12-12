import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";

async function pedir(fd: FormData) {
  "use server";
  const h = await headers(); const host = h.get("x-forwarded-host") ?? h.get("host"); const proto = h.get("x-forwarded-proto") ?? "https";
  const sb = await supabaseServer();
  // Resposta sempre igual: não revela se o e-mail existe.
  await sb.auth.resetPasswordForEmail(String(fd.get("email") ?? "").trim(), { redirectTo: `${proto}://${host}/auth/callback?next=/conta` });
  redirect("/recuperar?enviado=1");
}

export default async function Recuperar({ searchParams }: { searchParams: Promise<{ enviado?: string }> }) {
  const { enviado } = await searchParams;
  return (
    <main className="min-h-screen grid place-items-center p-6">
      <form action={pedir} className="w-full max-w-sm bg-surface border border-line rounded-2xl p-8 space-y-4">
        <div className="text-gold text-xs tracking-[.2em]">REIS LOBO</div>
        <h1 className="text-2xl">Recuperar senha</h1>
        <input name="email" type="email" required placeholder="E-mail da sua conta" className="w-full bg-bg border border-line rounded-lg p-3" />
        {enviado && <p className="text-sm text-ok">Se o e-mail existir, enviamos um link para redefinir a senha. O link expira em pouco tempo.</p>}
        <button className="w-full bg-gold text-bg font-semibold rounded-lg p-3">Enviar link</button>
        <Link href="/login" className="block text-center text-xs text-na hover:text-gold">Voltar ao login</Link>
      </form>
    </main>
  );
}
