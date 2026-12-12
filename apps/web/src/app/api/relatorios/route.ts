import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";
import { toPdf, toXlsx, type Report } from "@/lib/report-files";

export const runtime = "nodejs";
export const maxDuration = 60;

const q = z.object({ kind: z.enum(["executivo", "fila", "protecao", "ia", "custos", "auditoria"]), fmt: z.enum(["pdf", "xlsx"]), de: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), ate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
const err = (m: string, s: number) => NextResponse.json({ error: m }, { status: s, headers: { "cache-control": "no-store" } });

export async function GET(req: NextRequest) {
  const p = q.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!p.success) return err("Parâmetros inválidos.", 400);
  const c = await getContext();
  if (!c?.orgId) return err("Não autenticado.", 401);
  const { data, error } = await c.sb.rpc("report_data", { org: c.orgId, p_kind: p.data.kind, p_from: p.data.de, p_to: p.data.ate, p_fmt: p.data.fmt });
  if (error) return err(error.message.includes("autorizado") ? "Seu perfil não pode gerar este relatório." : error.message.slice(0, 200), error.message.includes("autorizado") ? 403 : 400);
  const rep = data as Report; const name = `relatorio-${p.data.kind}-${p.data.de}_${p.data.ate}`;
  const body = p.data.fmt === "pdf" ? await toPdf(rep) : await toXlsx(rep);
  return new NextResponse(body as BodyInit, { headers: {
    "content-type": p.data.fmt === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "content-disposition": `attachment; filename="${name}.${p.data.fmt}"`, "cache-control": "no-store" } });
}
