import { getContext } from "@/lib/supabase/server";
import { book, cancel, removeAvailability, reschedule, saveAvailability } from "./actions";

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const fmt = (d: string) => new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const lower = (r: string) => { const m = r.match(/[\[(]"?([^",]+)/); const t = (m?.[1] ?? "").replace(" ", "T"); return /[+-]\d{2}$/.test(t) ? t + ":00" : t; };
const iso = (d: Date) => d.toISOString().slice(0, 10);

export default async function Agenda({ searchParams }: { searchParams: Promise<{ staff?: string; contact?: string; q?: string; erro?: string; ok?: string }> }) {
  const sp = await searchParams;
  const { sb, orgId, user, role } = (await getContext())!;
  const canAct = ["master_admin", "admin", "supervisor", "operator"].includes(role ?? "");
  const canManage = ["master_admin", "admin", "supervisor"].includes(role ?? "");
  const { data: staff } = await sb.rpc("list_staff", { org: orgId! });
  const list = (staff as any[] | null) ?? [];
  const sid = list.find((s) => s.user_id === sp.staff)?.user_id ?? list.find((s) => s.user_id === user.id)?.user_id ?? list[0]?.user_id;
  const from = new Date(), to = new Date(Date.now() + 14 * 864e5);
  const q = (sp.q ?? "").trim().slice(0, 60);
  const [slots, av, ap, found, pre] = await Promise.all([
    sid ? sb.rpc("free_slots", { p_staff: sid, p_from: iso(from), p_to: iso(to), p_minutes: 30 }) : Promise.resolve({ data: [] }),
    sid ? sb.from("staff_availability").select("id,weekday,start_time,end_time,slot_minutes").eq("user_id", sid).order("weekday").order("start_time") : Promise.resolve({ data: [] }),
    sb.from("appointments").select("id,slot,status,staff_id,contact_id,contacts(full_name)").eq("organization_id", orgId!).eq("status", "scheduled").order("slot").limit(100),
    q ? sb.from("contacts").select("id,full_name").eq("organization_id", orgId!).ilike("full_name", `%${q.replace(/[%_]/g, "")}%`).limit(8) : Promise.resolve({ data: [] }),
    sp.contact && /^[0-9a-f-]{36}$/.test(sp.contact) ? sb.from("contacts").select("id,full_name,status").eq("id", sp.contact).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const free = ((slots.data as any[]) ?? []).map((s) => s.slot_start as string);
  const sname = (id: string) => list.find((s) => s.user_id === id)?.full_name ?? "—";
  const target = (pre as any).data;
  const options = [...(target ? [target] : []), ...(((found as any).data as any[]) ?? [])];
  const appts = ((ap.data as any[]) ?? []).filter((a) => !sid || a.staff_id === sid);
  return (
    <div className="space-y-5">
      <h1 className="text-3xl">Agenda</h1>
      {sp.erro && <p role="alert" className="text-crit text-sm">{sp.erro}</p>}{sp.ok && <p className="text-ok text-sm">{sp.ok}</p>}
      <p className="text-xs text-na">Lembretes automáticos por e-mail/WhatsApp: pendentes (canais ainda não conectados). Calendário Google: aguardando autorização, nada sincronizado.</p>
      <form className="flex gap-2 items-center"><label className="text-xs text-na">Agenda de</label>
        <select name="staff" defaultValue={sid} className="bg-surface border border-line rounded p-2 text-sm">{list.map((s) => <option key={s.user_id} value={s.user_id}>{s.full_name}</option>)}</select>
        {sp.contact && <input type="hidden" name="contact" value={sp.contact} />}<button className="border border-line rounded px-3 py-2 text-xs">Ver</button></form>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="bg-surface border border-line rounded-xl p-4 space-y-3">
          <h2 className="text-xs text-gold uppercase tracking-wider">Agendar reunião (30 min)</h2>
          <form className="flex gap-2"><input type="hidden" name="staff" value={sid} /><input name="q" defaultValue={q} placeholder="Buscar pessoa pelo nome" className="flex-1 bg-bg border border-line rounded p-2 text-sm" /><button className="border border-line rounded px-3 text-xs">Buscar</button></form>
          {canAct && sid && <form action={book.bind(null, sid)} className="space-y-2">
            <select name="contact" required defaultValue={target?.id} className="w-full bg-bg border border-line rounded p-2 text-sm"><option value="">Selecione a pessoa</option>{options.map((c: any) => <option key={c.id} value={c.id} disabled={c.status === "do_not_contact"}>{c.full_name}{c.status === "do_not_contact" ? " (não contatar)" : ""}</option>)}</select>
            <select name="slot" required size={8} className="w-full bg-bg border border-line rounded p-2 text-sm">{free.slice(0, 120).map((s) => <option key={s} value={s}>{fmt(s)}</option>)}</select>
            {!free.length && <p className="text-xs text-warn">Sem horários livres nos próximos 14 dias. Defina a disponibilidade abaixo.</p>}
            <button className="bg-gold text-bg rounded px-4 py-2 text-sm font-semibold">Agendar</button></form>}
        </section>
        <section className="bg-surface border border-line rounded-xl p-4 space-y-3">
          <h2 className="text-xs text-gold uppercase tracking-wider">Disponibilidade semanal</h2>
          <ul className="text-sm space-y-1">{(av.data as any[])?.map((a) => <li key={a.id} className="flex justify-between"><span>{DIAS[a.weekday]} {String(a.start_time).slice(0, 5)}–{String(a.end_time).slice(0, 5)} · {a.slot_minutes} min</span>
            {(canManage || sid === user.id) && <form action={removeAvailability.bind(null, sid, a.id)}><button className="text-xs text-crit">remover</button></form>}</li>)}{!(av.data as any[])?.length && <li className="text-xs text-na">Nenhuma disponibilidade cadastrada.</li>}</ul>
          {sid && (canManage || sid === user.id) && <form action={saveAvailability.bind(null, sid)} className="flex flex-wrap gap-2 items-end">
            <select name="weekday" className="bg-bg border border-line rounded p-1.5 text-xs">{DIAS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
            <input name="start" type="time" defaultValue="09:00" className="bg-bg border border-line rounded p-1.5 text-xs" /><input name="end" type="time" defaultValue="17:00" className="bg-bg border border-line rounded p-1.5 text-xs" />
            <input name="slot" type="number" defaultValue={30} min={10} max={240} className="w-16 bg-bg border border-line rounded p-1.5 text-xs" /><button className="border border-gold text-gold rounded px-3 py-1.5 text-xs">Adicionar</button></form>}
        </section>
      </div>
      <section className="bg-surface border border-line rounded-xl p-4">
        <h2 className="text-xs text-gold uppercase tracking-wider mb-3">Próximas reuniões</h2>
        <ul className="space-y-3">{appts.map((a) => <li key={a.id} className="text-sm border-b border-line pb-3 last:border-0">
          <div>{fmt(lower(String(a.slot)))} · {a.contacts?.full_name} <span className="text-na text-xs">· {sname(a.staff_id)}</span></div>
          {canAct && <div className="flex flex-wrap gap-2 mt-2">
            <form action={cancel.bind(null, sid, a.id)} className="flex gap-1"><input name="reason" required minLength={3} placeholder="Motivo do cancelamento" className="bg-bg border border-line rounded p-1.5 text-xs" /><button className="border border-crit text-crit rounded px-2 text-xs">Cancelar</button></form>
            <form action={reschedule.bind(null, sid, a.id)} className="flex gap-1"><select name="slot" required className="bg-bg border border-line rounded p-1.5 text-xs"><option value="">Novo horário</option>{free.slice(0, 60).map((s) => <option key={s} value={s}>{fmt(s)}</option>)}</select><button className="border border-line rounded px-2 text-xs">Reagendar</button></form></div>}
        </li>)}{!appts.length && <li className="text-xs text-na">Nenhuma reunião agendada.</li>}</ul>
      </section>
    </div>
  );
}
