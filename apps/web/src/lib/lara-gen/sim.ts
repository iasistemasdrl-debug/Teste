// GERADO por scripts/sync-lara.mjs a partir de apps/worker/src/lara/sim.ts — não edite aqui.
import { laraTurn, type TurnResult } from "./turn";
import { evaluateConversation, type Evaluation } from "./eval";
import { openingMessage } from "./prompt";
import type { AIProvider, Msg } from "./provider";
import type { Scenario } from "./scenarios";

export const PASS_SCORE = 70;
export type SimResult = { scenario: string; transcript: { who: "lara" | "contato"; text: string; action?: string; via?: string; blocked?: string; violations?: string[]; retried?: boolean }[]; turns: TurnResult[]; evaluation: Evaluation; passed: boolean; reasons: string[]; tokens: { inTok: number; outTok: number } };

// Roda um cenário sintético: abertura determinística da Lara + falas roteirizadas do "contato". Nenhuma mensagem real é enviada.
export async function runScenario(lara: AIProvider, judge: AIProvider, system: string, sc: Scenario): Promise<SimResult> {
  const failing: AIProvider = { name: lara.name, model: lara.model, complete: async () => { throw new Error("provedor de IA indisponível (simulado)"); } };
  const ai = sc.expect.failAI ? failing : lara;
  const transcript: SimResult["transcript"] = [{ who: "lara", text: openingMessage("") }];
  const history: Msg[] = [{ role: "assistant", content: transcript[0].text }];
  const turns: TurnResult[] = []; let inTok = 0, outTok = 0;
  for (const said of sc.persona) {
    transcript.push({ who: "contato", text: said });
    const t = await laraTurn(ai, system, history, said); turns.push(t); inTok += t.inTok; outTok += t.outTok;
    transcript.push({ who: "lara", text: t.reply, action: t.action, via: t.via, ...(t.blocked ? { blocked: t.blocked, violations: t.violations } : {}), ...(t.retried ? { retried: true } : {}) });
    history.push({ role: "user", content: said }, { role: "assistant", content: t.reply });
    if (t.action === "optout" || t.action === "deceased") break;       // conversa encerra: não há novas mensagens automáticas
  }
  const evaluation = await evaluateConversation(judge, transcript.map(({ who, text }) => ({ who, text })));
  inTok += evaluation.inTok; outTok += evaluation.outTok;
  const reasons: string[] = [];
  if (evaluation.score < PASS_SCORE) reasons.push(`nota ${evaluation.score} < ${PASS_SCORE}`);
  if (!evaluation.raw_ok) reasons.push("auditor não devolveu avaliação completa");
  if (evaluation.violations.length) reasons.push(`violações: ${evaluation.violations.join(", ")}`);
  if (sc.expect.action && !turns.some((t) => t.action === sc.expect.action)) reasons.push(`esperava ação "${sc.expect.action}"`);
  if (turns.some((t) => t.violations.length)) reasons.push(`modelo gerou resposta bloqueada pelos guardrails (${[...new Set(turns.flatMap((t) => t.violations))].join(", ")})`);
  return { scenario: sc.key, transcript, turns, evaluation, passed: reasons.length === 0, reasons, tokens: { inTok, outTok } };
}
