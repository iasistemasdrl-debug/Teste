"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";

const uuid = z.string().uuid();
const back = (id: string, erro?: string) => `/conversas?c=${id}${erro ? `&erro=${encodeURIComponent(erro.slice(0, 160))}` : ""}`;

export async function sendMessage(conv: string, fd: FormData) {
  conv = uuid.parse(conv);
  const c = await getContext(); if (!c) return;
  const { error } = await c.sb.rpc("post_message", { p_conv: conv, p_body: String(fd.get("body") ?? ""), p_internal: fd.get("internal") === "on" });
  revalidatePath("/conversas"); redirect(back(conv, error?.message));
}
export async function recordInbound(conv: string, fd: FormData) {
  conv = uuid.parse(conv);
  const c = await getContext(); if (!c) return;
  const { error } = await c.sb.rpc("record_inbound", { p_conv: conv, p_body: String(fd.get("body") ?? "") });
  revalidatePath("/conversas"); redirect(back(conv, error?.message));
}
export async function setMode(conv: string, mode: "ai" | "human") {
  conv = uuid.parse(conv);
  const c = await getContext(); if (!c) return;
  const { error } = await c.sb.rpc("set_conversation_mode", { p_conv: conv, p_mode: mode });
  revalidatePath("/conversas"); redirect(back(conv, error?.message));
}
export async function assign(conv: string, fd: FormData) {
  conv = uuid.parse(conv);
  const to = String(fd.get("user") ?? ""); const c = await getContext(); if (!c) return;
  const { error } = await c.sb.rpc("assign_conversation", { p_conv: conv, p_user: to ? uuid.parse(to) : null, p_reason: String(fd.get("reason") ?? "") });
  revalidatePath("/conversas"); redirect(back(conv, error?.message));
}
export async function openConversation(contact: string, channel: string) {
  const ch = z.enum(["whatsapp", "email", "voice"]).parse(channel);
  const c = await getContext(); if (!c) return;
  const { data, error } = await c.sb.rpc("open_conversation", { p_contact: uuid.parse(contact), p_channel: ch });
  if (error || !data) redirect(`/contatos/${contact}`);
  redirect(back(data as string));
}
