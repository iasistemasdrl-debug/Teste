import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";

async function login(fd: FormData) {
  "use server";
  const sb = await supabaseServer();
  const { error } = await sb.auth.signInWithPassword({ email: String(fd.get("email")), password: String(fd.get("password")) });
  if (error) redirect("/login?erro=1");
  redirect("/");
}

export default async function Login({ searchParams }: { searchParams: Promise<{ erro?: string }> }) {
  const { erro } = await searchParams;
  return (
    <main className="min-h-screen grid place-items-center p-6">
      <form action={login} className="w-full max-w-sm bg-surface border border-line rounded-2xl p-8 space-y-4">
        <div className="text-gold text-xs tracking-[.2em]">REIS LOBO</div>
        <h1 className="text-3xl font-medium">Lara</h1>
        <input name="email" type="email" required placeholder="E-mail" className="w-full bg-bg border border-line rounded-lg p-3" />
        <input name="password" type="password" required placeholder="Senha" className="w-full bg-bg border border-line rounded-lg p-3" />
        {erro && <p role="alert" className="text-crit text-sm">Credenciais inválidas.</p>}
        <button className="w-full bg-gold text-bg font-semibold rounded-lg p-3">Entrar</button>
        <Link href="/recuperar" className="block text-center text-xs text-na hover:text-gold">Esqueci minha senha</Link>
      </form>
    </main>
  );
}
