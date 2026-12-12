export type Level = "ok" | "warn" | "risk" | "crit" | "na";
const color: Record<Level, string> = { ok: "bg-ok", warn: "bg-warn", risk: "bg-risk", crit: "bg-crit", na: "bg-na" };
const label: Record<Level, string> = { ok: "Saudável", warn: "Atenção", risk: "Risco elevado", crit: "Crítico / suspenso", na: "Não configurado" };
export function Dot({ level }: { level: Level }) { return <span className={`inline-block size-2 rounded-full ${color[level]}`} />; }
export function Badge({ level }: { level: Level }) { return <span className="inline-flex items-center gap-2 text-xs"><Dot level={level} />{label[level]}</span>; }
export function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="bg-surface border border-line rounded-xl p-5"><h2 className="text-xs text-gold tracking-wider uppercase mb-3">{title}</h2>{children}</section>;
}
export function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return <div className="bg-surface border border-line rounded-xl p-5"><div className="text-sm text-na">{label}</div><div className="text-3xl mt-1">{value}</div>{hint && <div className="text-xs text-na mt-1">{hint}</div>}</div>;
}
