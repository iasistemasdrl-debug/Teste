import { NextResponse, type NextRequest } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";

// Recebe o link do e-mail de recuperação (fluxo PKCE), cria a sessão e marca, por 10 min, que a troca de senha dispensa a senha atual.
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const next = req.nextUrl.searchParams.get("next");
  const dest = next === "/conta" ? "/conta" : "/";
  if (!code) return NextResponse.redirect(new URL("/login?erro=1", req.url));
  const sb = await supabaseServer();
  const { error } = await sb.auth.exchangeCodeForSession(code);
  if (error) return NextResponse.redirect(new URL("/recuperar", req.url));
  const res = NextResponse.redirect(new URL(dest, req.url));
  if (dest === "/conta") res.cookies.set("lara_recovery", "1", { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 600 });
  return res;
}
