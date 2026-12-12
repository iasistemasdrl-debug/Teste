import { NextResponse } from "next/server";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";
import { applyPlan, buildPlan, emptyStats, type Stats } from "@/lib/import-plan";

export const maxDuration = 60;
const Row = z.object({ name: z.string().max(300).optional(), cpf: z.string().max(40).optional(), phones: z.array(z.string().max(40)).max(10).optional(), emails: z.array(z.string().max(300)).max(10).optional(), processo: z.string().max(100).optional(), precatorio: z.string().max(100).optional(), ente: z.string().max(200).optional(), titular: z.string().max(100).optional() });
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), filename: z.string().max(200), origin: z.string().min(10).max(1000), basis: z.string().min(10).max(1000) }),
  z.object({ action: z.literal("preview"), rows: z.array(Row).max(500), seen: z.array(z.string()).max(5000).optional() }),
  z.object({ action: z.literal("commit"), importId: z.string().uuid(), rows: z.array(Row).max(500), seen: z.array(z.string()).max(5000).optional() }),
  z.object({ action: z.literal("finish"), importId: z.string().uuid(), stats: z.record(z.string(), z.number()) }),
]);

export async function POST(req: Request) {
  const ctx = await getContext();
  if (!ctx?.orgId) return NextResponse.json({ error: "não autenticado" }, { status: 401 });
  if (!["master_admin", "admin", "supervisor", "operator"].includes(ctx.role ?? "")) return NextResponse.json({ error: "sem permissão" }, { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "requisição inválida" }, { status: 400 });
  const b = parsed.data, { sb, orgId } = ctx;
  try {
    if (b.action === "start") {
      const { data, error } = await sb.from("contact_imports").insert({ organization_id: orgId, filename: b.filename, origin_declared: b.origin, authorization_basis: b.basis, status: "processing", created_by: ctx.user.id }).select("id").single();
      if (error) throw error;
      await sb.rpc("log_audit", { org: orgId, p_action: "import.start", p_entity_type: "contact_import", p_entity_id: data.id, p_details: { filename: b.filename } });
      return NextResponse.json({ importId: data.id });
    }
    if (b.action === "finish") {
      await sb.from("contact_imports").update({ status: "done", stats: b.stats }).eq("id", b.importId);
      await sb.rpc("log_audit", { org: orgId, p_action: "import.finish", p_entity_type: "contact_import", p_entity_id: b.importId, p_details: b.stats });
      return NextResponse.json({ ok: true });
    }
    // O cliente envia as chaves já vistas só para detectar duplicados dentro do arquivo entre lotes
    const seen = new Set(b.seen ?? []);
    const plan = await buildPlan(sb, orgId!, b.rows, seen);
    if (b.action === "commit") await applyPlan(sb, orgId!, b.importId, plan);
    return NextResponse.json({ stats: plan.stats as Stats, seen: [...seen] });
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message ?? e).slice(0, 300) }, { status: 500 });
  }
}
void emptyStats;
