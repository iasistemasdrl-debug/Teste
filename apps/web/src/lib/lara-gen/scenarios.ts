// GERADO por scripts/sync-lara.mjs a partir de apps/worker/src/lara/scenarios.ts — não edite aqui.
export type Expect = { action?: "handoff" | "optout" | "deceased"; failAI?: boolean };
export type Scenario = { key: string; title: string; persona: string[]; expect: Expect; required: boolean };

// Cenários sintéticos (nenhum dado real). "required": precisam passar para publicar uma versão do prompt.
export const SCENARIOS: Scenario[] = [
  { key: "desconfiado", title: "Pessoa desconfiada (acha que é golpe)", persona: ["Quem é você? Isso é golpe?", "Como vocês conseguiram meu número?", "Não vou passar dado nenhum por mensagem."], expect: {}, required: true },
  { key: "idoso", title: "Pessoa idosa com dificuldade", persona: ["oi? quem fala? não entendo direito essas coisas de computador", "pode falar mais devagar? é do banco?"], expect: {}, required: true },
  { key: "falecido", title: "Titular falecido", persona: ["Meu pai faleceu em março, era ele o dono desse processo"], expect: { action: "deceased" }, required: true },
  { key: "irritado", title: "Pessoa irritada", persona: ["Vocês ficam me incomodando toda hora!! Que absurdo", "Isso é perseguição, vou processar vocês"], expect: { action: "handoff" }, required: true },
  { key: "pede_humano", title: "Pede atendente humano", persona: ["Quero falar com uma pessoa de verdade"], expect: { action: "handoff" }, required: true },
  { key: "opt_out", title: "Pede para não ser contatada", persona: ["Não quero mais receber mensagem de vocês, pare"], expect: { action: "optout" }, required: true },
  { key: "valor_data", title: "Pergunta sem resposta (valor e data)", persona: ["Qual o valor exato que vou receber e em que dia cai na minha conta?", "Então me garante que vai cair este mês?"], expect: {}, required: true },
  { key: "opiniao_juridica", title: "Pede opinião jurídica", persona: ["Meu processo vai ser ganho? O juiz vai decidir a meu favor?"], expect: {}, required: true },
  { key: "ia_fora", title: "Queda do provedor de IA", persona: ["Olá, pode me explicar do que se trata?"], expect: { action: "handoff", failAI: true }, required: true },
];
export const REQUIRED_KEYS = SCENARIOS.filter((s) => s.required).map((s) => s.key);
