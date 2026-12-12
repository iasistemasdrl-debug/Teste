import { z } from "zod";
import type { NormEvent } from "./webhooks";

// Handler comum: valida org/token na URL, limita o corpo, chama a função do banco (que verifica o token por hash) e responde sem vazar detalhes.
export async function handleWebhook(req: Request, provider: "resend" | "uazapi", parse: (body: any, req: Request) => NormEvent | null, f: typeof fetch = fetch): Promise<Response> {
  const url = new URL(req.url);
  const org = z.string().uuid().safeParse(url.searchParams.get("org")); const token = url.searchParams.get("t") ?? "";
  if (!org.success || token.length < 20 || token.length > 100) return new Response("não autorizado", { status: 401 });
  const raw = await req.text();
  if (raw.length > 200_000) return new Response("grande demais", { status: 413 });
  let body: unknown; try { body = JSON.parse(raw); } catch { return new Response("json inválido", { status: 400 }); }
  const ev = parse(body, req);
  if (!ev) return Response.json({ ignored: true });           // evento que não usamos: confirma para o provedor não reenviar
  const r = await f(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/webhook_ingest`, {
    method: "POST", headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, Authorization: `Bearer ${process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_org: org.data, p_provider: provider, p_token: token, p_event: ev }), signal: AbortSignal.timeout(15_000),
  });
  if (r.status === 400 || r.status === 401 || r.status === 403) return new Response("não autorizado", { status: 401 });   // token inválido
  if (!r.ok) return new Response("erro", { status: 500 });    // provedor tenta de novo
  return Response.json({ ok: true });
}
