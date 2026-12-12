"use client";
import { useActionState } from "react";
import { connectLine, type QrState } from "./actions";

export function Connect({ id }: { id: string }) {
  const [s, act, pending] = useActionState<QrState, FormData>(connectLine, {});
  return (
    <form action={act} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <label className="text-[11px] text-na flex gap-1 items-center"><input type="checkbox" name="pair" /> usar código de pareamento em vez de QR</label>
      <button disabled={pending} className="border border-gold text-gold rounded px-3 py-1 text-xs">{pending ? "Gerando…" : "Conectar WhatsApp"}</button>
      {s.message && <p className="text-xs text-na">{s.message}</p>}
      {s.qr && /* eslint-disable-next-line @next/next/no-img-element */ <img src={s.qr} alt="QR Code do WhatsApp" className="bg-white p-2 rounded w-48 h-48" />}
      {s.pair && <p className="text-lg tracking-widest text-gold">{s.pair}</p>}
    </form>
  );
}
