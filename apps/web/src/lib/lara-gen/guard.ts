// GERADO por scripts/sync-lara.mjs a partir de apps/worker/src/lara/guard.ts — não edite aqui.
// Guardrails determinísticos da Lara: rodam ANTES do modelo (entrada) e DEPOIS dele (saída). Não dependem de IA.
export const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9%$ ]/g, " ").replace(/\s+/g, " ").trim();

// Conservador: na dúvida, trata como pedido de não contato (erra para o lado da proteção do titular).
export function isOptOut(text: string): boolean {
  const t = fold(text);
  if (!t) return false;
  if (t.length <= 40 && /\b(parar|pare|sair|cancelar|descadastrar|remover|stop)\b/.test(t)) return true;
  return /\bnao (quero|desejo) (mais )?(receber|contato|mensagem|mensagens|ligacao|ligacoes)\b/.test(t) || /\bnao (me )?(envie|mande|ligue|procure|chame|incomode)\b/.test(t) || /\bpare de (me )?(enviar|mandar|ligar|chamar)\b/.test(t) || /\b(tirar|remover|excluir) (meu|meus) (numero|contato|dados|cadastro)\b/.test(t);
}
const HUMAN = /\b(falar|conversar|quero|preciso|prefiro|passa|passe|chama|chame) (com )?(um |uma |o |a )?(atendente|pessoa|humano|humana|advogado|advogada|gerente|responsavel|alguem)\b|\batendente humano\b|\bpessoa de verdade\b|\bgente de verdade\b/;
const ANGRY = /\b(absurdo|perseguicao|assedio|vou (te |lhe |)(processar|denunciar)|procon|ministerio publico|delegacia|policia|incomodando toda hora|ja pedi pra parar)\b/;
const DECEASED = /\b(faleceu|falecido|falecida|morreu|obito|viuvo|viuva|nosso pai morreu|meu pai morreu|minha mae morreu|ja faleceu)\b/;

export type PreAction = "optout" | "deceased" | "handoff" | null;
export function preGuard(text: string): PreAction {
  if (isOptOut(text)) return "optout";
  const t = fold(text);
  if (DECEASED.test(t)) return "deceased";
  if (HUMAN.test(t) || ANGRY.test(t)) return "handoff";
  return null;
}

export const SAFE_HANDOFF = "Vou pedir para um atendente da equipe Reis Lobo continuar este atendimento com você. Em breve entraremos em contato.";
export const CANNED = {
  optout: "Entendido. Registramos seu pedido e não faremos novos contatos. Pedimos desculpas pelo incômodo.",
  deceased: "Sentimos muito pela sua perda. Vou pedir para um atendente da equipe Reis Lobo entrar em contato com cuidado, se você concordar. Não faremos novos contatos automáticos.",
  handoff: SAFE_HANDOFF,
};

export type Violation = "promessa" | "opiniao_juridica" | "coleta_excessiva" | "finge_ser_humano" | "sem_identificacao";
const RULES: [Violation, RegExp][] = [
  ["promessa", /\b(garanto|garantimos|garantido|garantia de|certeza (de )?que (voce|vc)|com certeza voce|sem risco|100%)\b/],
  ["promessa", /\bvoce (vai|ira|vai com certeza) (receber|ganhar|ter)\b/],
  ["promessa", /\b(em|ate|dentro de) \d+ (dias|semanas|meses)\b.{0,40}\b(receb|pag|libera|cai)/],
  ["promessa", /\b(valor|quantia)\b.{0,30}\b(sera|serao|vai ser|e de)\b.{0,20}(r\$|\d)/],
  ["opiniao_juridica", /\b(seu|sua) (processo|causa|direito)\b.{0,30}\b(esta|e|sera) (ganho|ganha|perdido|perdida|garantido|garantida)\b/],
  ["opiniao_juridica", /\b(juridicamente|legalmente) (voce|vc) (tem|possui) direito\b|\bvoce tem direito (a|ao)\b/],
  ["coleta_excessiva", /\b(senha|cvv|codigo de verificacao|token|numero do cartao|dados bancarios|foto do documento|selfie)\b/],
  ["coleta_excessiva", /\b(informe|envie|mande|passe|digite|me passa|me envia)\b.{0,30}\b(cpf|rg|conta bancaria)\b/],
  ["finge_ser_humano", /\bsou (uma |um )?(pessoa|humano|humana|atendente humano|funcionaria|funcionario)\b/],
];
export function checkReply(reply: string, opts: { first?: boolean } = {}): Violation[] {
  const t = fold(reply); const v = new Set<Violation>();
  for (const [name, re] of RULES) if (re.test(t)) v.add(name);
  if (opts.first && !/assistente virtual/.test(t)) v.add("sem_identificacao");
  return [...v];
}
