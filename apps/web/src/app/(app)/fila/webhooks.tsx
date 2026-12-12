"use client";
import { useActionState } from "react";
import { createWebhook, type WhState } from "./actions";

export function NewWebhook({ provider }: { provider: "resend" | "uazapi" }) {
  const [s, act, pending] = useActionState<WhState, FormData>(createWebhook, {});
  return (
    <form action={act} className="space-y-2">
      <input type="hidden" name="provider" value={provider} />
      <button disabled={pending} className="border border-gold text-gold rounded px-3 py-1 text-xs">Gerar URL do webhook ({provider === "resend" ? "Resend" : "UAZAPI"})</button>
      {s.message && <p className="text-xs text-warn">{s.message}</p>}
      {s.url && <code className="block break-all bg-bg border border-gold/40 rounded p-2 text-xs select-all">{s.url}</code>}
    </form>
  );
}
