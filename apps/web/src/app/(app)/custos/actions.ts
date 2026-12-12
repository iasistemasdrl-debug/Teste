"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";

export async function addCost(fd: FormData) {
  const p = z.object({ provider: z.string().min(2).max(60), kind: z.enum(["contracted", "estimated", "actual"]), amount: z.coerce.number().positive().max(10_000_000), currency: z.enum(["BRL", "USD"]) }).safeParse(Object.fromEntries(fd));
  const c = await getContext();
  if (!p.success || !c?.orgId) return;
  await c.sb.from("cost_events").insert({ organization_id: c.orgId, provider: p.data.provider, kind: p.data.kind, amount_cents: Math.round(p.data.amount * 100), currency: p.data.currency });
  await c.sb.rpc("log_audit", { org: c.orgId, p_action: "cost.add", p_entity_type: "cost", p_entity_id: p.data.provider, p_details: { kind: p.data.kind, currency: p.data.currency } });
  revalidatePath("/custos");
}
export async function setBudget(fd: FormData) {
  const p = z.object({ currency: z.enum(["BRL", "USD"]), amount: z.coerce.number().positive().max(100_000_000) }).safeParse(Object.fromEntries(fd));
  const c = await getContext();
  if (!p.success || !c?.orgId) return;
  await c.sb.from("system_settings").upsert({ organization_id: c.orgId, key: `budget_${p.data.currency}`, value: { cents: Math.round(p.data.amount * 100) } });
  await c.sb.rpc("log_audit", { org: c.orgId, p_action: "budget.set", p_entity_type: "budget", p_entity_id: p.data.currency, p_details: {} });
  revalidatePath("/custos");
}
