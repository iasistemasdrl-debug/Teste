"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";

export async function setBreaker(fd: FormData) {
  const p = z.object({ scope: z.enum(["organization", "channel", "provider", "campaign"]), key: z.string().min(1).max(80), open: z.enum(["1", "0"]), reason: z.string().min(5).max(300) }).safeParse(Object.fromEntries(fd));
  const c = await getContext();
  if (!p.success || !c?.orgId) return;
  await c.sb.rpc("set_breaker", { org: c.orgId, p_scope: p.data.scope, p_key: p.data.key, p_open: p.data.open === "1", p_reason: p.data.reason });
  revalidatePath("/controle"); revalidatePath("/protecao");
}
