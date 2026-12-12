"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";
export async function review(id: string, status: "approved" | "rejected", fd: FormData) {
  const c = await getContext(); if (!c) return;
  await c.sb.rpc("review_evaluation", { p_id: z.string().uuid().parse(id), p_status: status, p_note: String(fd.get("note") ?? "").slice(0, 500) });
  revalidatePath("/lara/auditoria");
}
