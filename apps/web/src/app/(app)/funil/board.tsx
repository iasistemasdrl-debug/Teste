"use client";
import { useState } from "react";
import { moveContact } from "./actions";

type Stage = { key: string; name: string }; type C = { id: string; full_name: string; stage: string };
export default function Board({ stages, contacts }: { stages: Stage[]; contacts: C[] }) {
  const [items, setItems] = useState(contacts); const [err, setErr] = useState("");
  async function drop(stage: string, id: string) {
    const prev = items; setErr("");
    setItems(items.map((c) => (c.id === id ? { ...c, stage } : c)));
    const r = await moveContact(id, stage);
    if (r.error) { setItems(prev); setErr(r.error); }
  }
  return <>{err && <p role="alert" className="text-crit text-sm">{err}</p>}
    <div className="flex gap-3 overflow-x-auto pb-4">{stages.map((s) => {
      const list = items.filter((c) => c.stage === s.key);
      return <div key={s.key} onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(s.key, e.dataTransfer.getData("id"))} className="min-w-56 w-56 bg-surface border border-line rounded-xl p-3 shrink-0">
        <div className="text-xs text-gold mb-2 flex justify-between"><span>{s.name}</span><span className="text-na">{list.length}</span></div>
        <div className="space-y-2 min-h-16">{list.map((c) => <div key={c.id} draggable onDragStart={(e) => e.dataTransfer.setData("id", c.id)} className="bg-bg border border-line rounded-lg p-2 text-sm cursor-grab">{c.full_name}</div>)}</div>
      </div>;
    })}</div></>;
}
