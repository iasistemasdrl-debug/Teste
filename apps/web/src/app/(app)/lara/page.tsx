import { getContext } from "@/lib/supabase/server";
import { DEFAULT_PROMPT } from "@/lib/lara-gen/prompt";
import { SCENARIOS } from "@/lib/lara-gen/scenarios";
import { CRITERIA } from "@/lib/lara-gen/eval";
import { publish, saveSettings, savePrompt, simulate } from "./actions";

export const maxDuration = 120;     // o simulador chama a IA em sequência

const inp = "bg-bg border border-line rounded p-2 text-sm w-full";
type Run = { scenario: string; passed: boolean; score: number; reasons: string[]; transcript: { who: string; text: string }[]; created_at: string; tokens: { inTok?: number; outTok?: number } };

export default async function Lara({ searchParams }: { searchParams: Promise<{ v?: string; erro?: string; ok?: string }> }) {
  const sp = await searchParams;
  const { sb, orgId, role } = (await getContext())!;
  const admin = ["master_admin", "admin"].includes(role ?? ""), canEdit = admin || role === "supervisor";
  const [{ data: vs }, { data: settings }, { data: ints }] = await Promise.all([
    sb.from("ai_prompt_versions").select("id,version,name,model,status,content,created_at,override_reason").eq("organization_id", orgId!).eq("kind", "lara").order("version", { ascending: false }),
    sb.from("lara_settings").select("*").eq("organization_id", orgId!).maybeSingle(),
    sb.rpc("list_integrations", { org: orgId! }),
  ]);
  const versions = (vs as any[] | null) ?? [];
  const sel = versions.find((v) => v.id === sp.v) ?? versions.find((v) => v.status === "published") ?? versions[0];
  const { data: runsRaw } = sel && canEdit ? await sb.from("ai_sim_runs").select("scenario,passed,score,reasons,transcript,created_at,tokens").eq("prompt_version_id", sel.id).order("created_at", { ascending: false }) : { data: [] };
  const latest = new Map<string, Run>(); for (const r of (runsRaw as Run[] | null) ?? []) if (!latest.has(r.scenario)) latest.set(r.scenario, r);
  const approved = SCENARIOS.filter((s) => latest.get(s.key)?.passed).length;
  const ai = (ints as any[] | null)?.find((i) => i.provider === "anthropic");
  return (
    <div className="space-y-5">
      <h1 className="text-3xl">Lara: prompt, simulador e atendimento</h1>
      <p className={`text-sm ${ai?.enabled ? "text-ok" : "text-warn"}`}>{ai?.enabled ? "Integração Anthropic ativa." : "Anthropic não está ativa: o simulador e o atendimento automático não funcionam até você salvar, testar e ativar a chave em Configurações."}</p>
      {sp.erro && <p role="alert" className="text-crit text-sm">{sp.erro}</p>}{sp.ok && <p className="text-ok text-sm">{sp.ok}</p>}

      <section className="bg-surface border border-line rounded-xl p-4 space-y-3">
        <h2 className="text-xs text-gold uppercase tracking-wider">Atendimento automático</h2>
        <p className="text-xs text-na">Desligado por padrão. Só liga com um prompt publicado (aprovado nos {SCENARIOS.length} cenários) e a Anthropic ativa. Respostas da Lara passam pelas mesmas travas de envio (restrição de contato, disjuntores, ritmo da linha) e, em caso de dúvida, a conversa vai para a equipe.</p>
        <form action={saveSettings} className="grid gap-2 md:grid-cols-5 items-end">
          <label className="text-xs text-na flex gap-2 items-center md:col-span-1"><input type="checkbox" name="autoreply" defaultChecked={settings?.autoreply} disabled={!admin} /> Lara responde sozinha</label>
          <label className="text-xs text-na">Modelo da Lara<input name="model" defaultValue={settings?.model ?? "claude-haiku-5-5"} className={inp} disabled={!admin} /></label>
          <label className="text-xs text-na">Modelo do auditor<input name="judge" defaultValue={settings?.judge_model ?? "claude-haiku-5-5"} className={inp} disabled={!admin} /></label>
          <label className="text-xs text-na">% de respostas auditadas<input name="pct" type="number" min={0} max={100} defaultValue={settings?.audit_pct ?? 100} className={inp} disabled={!admin} /></label>
          {admin && <button className="border border-gold text-gold rounded px-3 py-2 text-xs">Salvar</button>}
        </form>
      </section>

      <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
        <aside className="bg-surface border border-line rounded-xl p-3 space-y-2">
          <h2 className="text-xs text-gold uppercase tracking-wider">Versões</h2>
          <ul className="space-y-1">{versions.map((v) => <li key={v.id}><a href={`/lara?v=${v.id}`} className={`block rounded p-2 text-sm ${sel?.id === v.id ? "bg-bg border border-gold/50" : "hover:bg-surface2"}`}>v{v.version} · {v.name}<div className={`text-[11px] ${v.status === "published" ? "text-ok" : "text-na"}`}>{v.status === "published" ? "PUBLICADA" : v.status === "draft" ? "rascunho" : "arquivada"} · {v.model}</div></a></li>)}{!versions.length && <li className="text-xs text-na">Nenhuma versão. Crie a primeira ao lado.</li>}</ul>
        </aside>
        <div className="space-y-4">
          {sel && canEdit && <section className="bg-surface border border-line rounded-xl p-4 space-y-3">
            <h2 className="text-xs text-gold uppercase tracking-wider">v{sel.version} · {sel.name} · simulador ({approved}/{SCENARIOS.length} aprovados)</h2>
            {sel.override_reason && <p className="text-xs text-warn">Publicada com justificativa: {sel.override_reason}</p>}
            <div className="flex flex-wrap gap-2">
              {admin && <form action={simulate.bind(null, sel.id)} className="flex gap-2"><select name="scenario" className="bg-bg border border-line rounded p-2 text-xs"><option value="all">Todos os cenários</option>{SCENARIOS.map((s) => <option key={s.key} value={s.key}>{s.title}</option>)}</select><button className="border border-gold text-gold rounded px-3 text-xs">Rodar simulação</button></form>}
              {admin && sel.status !== "published" && <form action={publish.bind(null, sel.id)} className="flex gap-2"><input name="override" placeholder="Justificativa (só se faltar aprovação)" className="bg-bg border border-line rounded p-2 text-xs w-64" /><button className="bg-gold text-bg rounded px-3 text-xs font-semibold">{sel.status === "archived" ? "Reverter para esta versão" : "Publicar"}</button></form>}
            </div>
            <ul className="space-y-2">{SCENARIOS.map((s) => { const r = latest.get(s.key); return (
              <li key={s.key} className="border border-line rounded-lg p-2 text-sm"><div className="flex justify-between gap-2"><span>{s.title}</span><span className={!r ? "text-na text-xs" : r.passed ? "text-ok text-xs" : "text-crit text-xs"}>{!r ? "não rodou" : `${r.passed ? "APROVADO" : "REPROVADO"} · nota ${r.score}`}</span></div>
                {r && <details className="text-xs text-na mt-1"><summary className="cursor-pointer">conversa simulada{r.reasons.length ? ` · ${r.reasons.join("; ")}` : ""}</summary><ol className="mt-1 space-y-1">{r.transcript.map((t, i) => <li key={i}><b className={t.who === "lara" ? "text-gold" : ""}>{t.who === "lara" ? "Lara" : "Contato (simulado)"}:</b> {t.text}</li>)}</ol></details>}</li>); })}</ul>
            <p className="text-[11px] text-na">Critérios do auditor (nota 0 a 100): {CRITERIA.map((c) => `${c.label} (${c.weight})`).join("; ")}. Cenários sintéticos: nenhum dado real, nenhuma mensagem enviada.</p>
          </section>}
          {canEdit && <section className="bg-surface border border-line rounded-xl p-4 space-y-2">
            <h2 className="text-xs text-gold uppercase tracking-wider">Nova versão do prompt</h2>
            <form action={savePrompt} className="space-y-2">
              <div className="grid grid-cols-2 gap-2"><input name="name" placeholder="Nome da versão" className={inp} /><input name="model" defaultValue={sel?.model ?? "claude-haiku-5-5"} className={inp} aria-label="Modelo" /></div>
              <textarea name="content" required rows={16} defaultValue={sel?.content ?? DEFAULT_PROMPT} className={`${inp} font-mono text-xs`} />
              <button className="border border-gold text-gold rounded px-4 py-2 text-xs">Salvar como rascunho</button>
            </form>
          </section>}
        </div>
      </div>
    </div>
  );
}
