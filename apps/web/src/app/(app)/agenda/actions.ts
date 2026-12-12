"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";

const uuid = z.string().uuid();
const to = (p: Record<string, string | undefined>, erro?: string, ok?: string) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v) u.set(k, v);
  if (erro) u.set("erro", erro.slice(0, 160)); if (ok) u.set("ok", ok);
  return `/agenda?${u}`;
};

export async function saveAvailability(staff: string, fd: FormData) {
  staff = uuid.parse(staff);
  const c = await getContext(); if (!c) return;
  const wd = z.coerce.number().int().min(0).max(6).safeParse(fd.get("weekday"));
  const st = z.string().regex(/^\d{2}:\d{2}$/).safeParse(fd.get("start")); const en = z.string().regex(/^\d{2}:\d{2}$/).safeParse(fd.get("end"));
  const sl = z.coerce.number().int().min(10).max(240).safeParse(fd.get("slot"));
  if (!wd.success || !st.success || !en.success || !sl.success || en.data <= st.data) redirect(to({ staff }, "Dados de disponibilidade inválidos."));
  const { error } = await c.sb.from("staff_availability").insert({ organization_id: c.orgId, user_id: staff, weekday: wd.data!, start_time: st.data!, end_time: en.data!, slot_minutes: sl.data! });
  revalidatePath("/agenda"); redirect(to({ staff }, error?.message, error ? undefined : "Disponibilidade salva."));
}
export async function removeAvailability(staff: string, id: string) {
  const c = await getContext(); if (!c) return;
  const { error } = await c.sb.from("staff_availability").delete().eq("id", uuid.parse(id));
  revalidatePath("/agenda"); redirect(to({ staff }, error?.message));
}
export async function book(staff: string, fd: FormData) {
  const contact = uuid.safeParse(fd.get("contact")); const slot = z.string().datetime().safeParse(fd.get("slot"));
  const c = await getContext(); if (!c) return;
  if (!contact.success || !slot.success) redirect(to({ staff }, "Escolha a pessoa e o horário."));
  const { error } = await c.sb.rpc("book_appointment", { p_contact: contact.data!, p_staff: uuid.parse(staff), p_start: slot.data!, p_minutes: 30 });
  revalidatePath("/agenda"); redirect(to({ staff }, error?.message, error ? undefined : "Reunião agendada."));
}
export async function cancel(staff: string, id: string, fd: FormData) {
  const c = await getContext(); if (!c) return;
  const reason = String(fd.get("reason") ?? "").trim();
  if (reason.length < 3) redirect(to({ staff }, "Informe o motivo do cancelamento."));
  const { error } = await c.sb.rpc("cancel_appointment", { p_id: uuid.parse(id), p_reason: reason.slice(0, 300) });
  revalidatePath("/agenda"); redirect(to({ staff }, error?.message, error ? undefined : "Reunião cancelada."));
}
export async function reschedule(staff: string, id: string, fd: FormData) {
  const slot = z.string().datetime().safeParse(fd.get("slot"));
  const c = await getContext(); if (!c) return;
  if (!slot.success) redirect(to({ staff }, "Escolha o novo horário."));
  const { error } = await c.sb.rpc("reschedule_appointment", { p_id: uuid.parse(id), p_start: slot.data!, p_staff: null });
  revalidatePath("/agenda"); redirect(to({ staff }, error?.message, error ? undefined : "Reunião reagendada."));
}
