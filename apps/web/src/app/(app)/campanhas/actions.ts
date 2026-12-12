"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";

const CH = { voice: "voice", whatsapp: "whatsapp", email: "email" } as const;
const INTEG: Record<string, string[]> = { voice: ["sip", "cartesia"], whatsapp: ["uazapi"], email: ["resend"] };
const ops = ["master_admin", "admin", "supervisor"];

export async function createCampaign(fd: FormData) {
  const p = z.object({ name: z.string().min(3).max(120), attempts: z.coerce.number().int().min(1).max(3), start: z.string().regex(/^\d\d:\d\d$/), end: z.string().regex(/^\d\d:\d\d$/) }).safeParse(Object.fromEntries(fd));
  const channels = fd.getAll("channels").map(String).filter((c) => c in CH);
  const c = await getContext();
  if (!p.success || !channels.length || !c?.orgId || !ops.includes(c.role ?? "")) return;
  const { data } = await c.sb.from("campaigns").insert({ organization_id: c.orgId, name: p.data.name, channels, max_attempts: p.data.attempts, window_start: p.data.start, window_end: p.data.end }).select("id").single();
  if (data) await c.sb.rpc("log_audit", { org: c.orgId, p_action: "campaign.create", p_entity_type: "campaign", p_entity_id: data.id, p_details: { channels } });
  revalidatePath("/campanhas");
}

export async function enroll(id: string) {
  const c = await getContext();
  if (!c?.orgId || !ops.includes(c.role ?? "")) return;
  await c.sb.rpc("enroll_campaign", { p_campaign: z.string().uuid().parse(id) });
  revalidatePath("/campanhas");
}

// Travas: sem disjuntor aberto, e cada canal precisa de integração ATIVA (testada). Não existe "ligar de mentira".
export async function setStatus(id: string, to: "running" | "paused" | "ended"): Promise<void> {
  const c = await getContext(); id = z.string().uuid().parse(id);
  if (!c?.orgId || !ops.includes(c.role ?? "")) return;
  if (to === "running") {
    const [{ data: camp }, { data: br }, { data: ints }, { data: lns }] = await Promise.all([
      c.sb.from("campaigns").select("channels,status").eq("id", id).single(),
      c.sb.from("circuit_breakers").select("scope,key").eq("organization_id", c.orgId).eq("state", "open"),
      c.sb.rpc("list_integrations", { org: c.orgId }),
      c.sb.from("channel_lines").select("kind").eq("organization_id", c.orgId).eq("enabled", true).eq("status", "connected"),
    ]);
    const lineKinds = new Set((lns ?? []).map((l) => l.kind));
    const LINE: Record<string, string> = { voice: "sip", whatsapp: "whatsapp" };
    if (!camp || camp.status === "ended") return;
    const open = new Set((br ?? []).map((b) => `${b.scope}:${b.key}`));
    const enabled = new Set((ints as any[] | null)?.filter((i) => i.enabled).map((i) => i.provider));
    const blocked = open.has("organization:all") || open.has(`campaign:${id}`) || camp.channels.some((ch: string) => open.has(`channel:${ch}`) || !INTEG[ch].every((p) => enabled.has(p)) || (ch in LINE && !lineKinds.has(LINE[ch])));
    if (blocked) { await c.sb.rpc("log_audit", { org: c.orgId, p_action: "campaign.start_blocked", p_entity_type: "campaign", p_entity_id: id, p_details: {} }); revalidatePath("/campanhas"); return; }
  }
  await c.sb.from("campaigns").update({ status: to }).eq("id", id);
  await c.sb.rpc("log_audit", { org: c.orgId, p_action: `campaign.${to}`, p_entity_type: "campaign", p_entity_id: id, p_details: {} });
  revalidatePath("/campanhas");
}
