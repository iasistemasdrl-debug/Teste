"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getContext } from "@/lib/supabase/server";
import { anthropicProvider } from "@/lib/lara-gen/provider";
import { SCENARIOS } from "@/lib/lara-gen/scenarios";
import { runScenario } from "@/lib/lara-gen/sim";

const uuid = z.string().uuid();
const go = (v: string | undefined, erro?: string, ok?: string): never => redirect(`/lara?${v ? `v=${v}&` : ""}${erro ? `erro=${encodeURIComponent(erro.slice(0, 220))}` : `ok=${encodeURIComponent(ok ?? "Feito.")}`}`);
const model = z.string().regex(/^[a-z0-9.-]{3,60}$/);

export async function savePrompt(fd: FormData) {
  const c = await getContext(); if (!c?.orgId) return go(undefined, "Sem organização.");
  const m = model.safeParse(String(fd.get("model") ?? "").trim()); if (!m.success) return go(undefined, "Modelo inválido.");
  const { data, error } = await c.sb.rpc("save_prompt_version", { org: c.orgId, p_name: String(fd.get("name") ?? ""), p_content: String(fd.get("content") ?? ""), p_model: m.data });
  revalidatePath("/lara"); return go(error ? undefined : String(data), error?.message, "Versão salva como rascunho. Rode o simulador antes de publicar.");
}

// Roda cenários SINTÉTICOS com a chave Anthropic do cofre. Nenhuma mensagem real é enviada a ninguém.
export async function simulate(versionId: string, fd: FormData) {
  const vid = uuid.parse(versionId); const which = String(fd.get("scenario") ?? "all");
  const c = await getContext();
  if (!c?.orgId || !["master_admin", "admin"].includes(c.role ?? "")) return go(vid, "Somente administrador roda o simulador.");
  const { data: ver } = await c.sb.from("ai_prompt_versions").select("content,model").eq("id", vid).eq("organization_id", c.orgId).single();
  if (!ver) return go(vid, "Versão não encontrada.");
  const { data: key } = await c.sb.rpc("get_integration_secret", { org: c.orgId, p_provider: "anthropic" });
  if (!key) return go(vid, "Salve a chave da Anthropic em Configurações para rodar o simulador.");
  const { data: st } = await c.sb.from("lara_settings").select("judge_model").eq("organization_id", c.orgId).maybeSingle();
  const lara = anthropicProvider(String(key), ver.model), judge = anthropicProvider(String(key), st?.judge_model ?? ver.model);
  const list = which === "all" ? SCENARIOS : SCENARIOS.filter((s) => s.key === which);
  let failed = 0, done = 0;
  for (const sc of list) {
    try {
      const r = await runScenario(lara, judge, String(ver.content), sc);
      await c.sb.rpc("record_sim_run", { org: c.orgId, p_version: vid, p_scenario: sc.key, p_model: ver.model, p_transcript: r.transcript, p_score: r.evaluation.score, p_criteria: r.evaluation.criteria, p_passed: r.passed, p_reasons: r.reasons, p_tokens: r.tokens });
      done++; if (!r.passed) failed++;
    } catch { failed++; }
  }
  revalidatePath("/lara"); return go(vid, undefined, `${done} cenário(s) executado(s); ${failed} reprovado(s) ou com erro.`);
}

export async function publish(versionId: string, fd: FormData) {
  const vid = uuid.parse(versionId); const c = await getContext(); if (!c?.orgId) return;
  const reason = String(fd.get("override") ?? "").trim();
  const { error } = await c.sb.rpc("publish_prompt_version", { org: c.orgId, p_id: vid, p_override_reason: reason || null });
  revalidatePath("/lara"); return go(vid, error?.message, "Versão publicada.");
}

export async function saveSettings(fd: FormData) {
  const c = await getContext(); if (!c?.orgId) return;
  const a = model.safeParse(String(fd.get("model") ?? "")), j = model.safeParse(String(fd.get("judge") ?? ""));
  if (!a.success || !j.success) return go(undefined, "Modelo inválido.");
  const pct = z.coerce.number().int().min(0).max(100).catch(100).parse(fd.get("pct"));
  const { error } = await c.sb.rpc("set_lara_settings", { org: c.orgId, p_autoreply: fd.get("autoreply") === "on", p_model: a.data, p_judge: j.data, p_audit_pct: pct });
  revalidatePath("/lara"); return go(undefined, error?.message, "Configuração da Lara salva.");
}
