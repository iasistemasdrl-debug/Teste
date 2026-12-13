// Registro de módulos do sistema. Status mantido manualmente a cada entrega (fonte: PROJECT_STATUS.md).
// "pronto" = implementado e testado; "parcial" = parte implementada; "pendente" = não iniciado.
export type ModStatus = "pronto" | "parcial" | "pendente";
export type Mod = { id: string; name: string; phase: 1 | 2 | 3; status: ModStatus; note: string; href?: string };

export const MODULES: Mod[] = [
  // Fase 1: fundação e controle
  { id: "auth", phase: 1, name: "Acesso e perfis", status: "parcial", note: "Login e 7 perfis com RLS; página Equipe (criar pessoa, perfil, ativar/desativar) e troca/recuperação de senha. Falta MFA e convite por e-mail.", href: "/" },
  { id: "audit", phase: 1, name: "Auditoria e rastreabilidade", status: "parcial", note: "Auditoria imutável e linha do tempo por contato. Falta trace_id ponta a ponta nos canais.", href: "/auditoria" },
  { id: "protect", phase: 1, name: "Proteção e botão de emergência", status: "parcial", note: "Disjuntores por canal/organização e interrupção geral. Falta motor automático de regras.", href: "/controle" },
  { id: "integ", phase: 1, name: "Integrações (cofre + teste real)", status: "pronto", note: "Credenciais no Vault, teste real de conexão e ativação só após teste.", href: "/configuracoes" },
  { id: "cost", phase: 1, name: "Controle de custos", status: "parcial", note: "Lançamento manual e orçamento com alerta de 80%. Falta leitura automática dos fornecedores.", href: "/custos" },
  // Fase 2: base e campanhas
  { id: "import", phase: 2, name: "Importação de bases", status: "parcial", note: "CSV/TXT com relatório prévio. Falta Excel/HTML e teste de volume (15–25 mil).", href: "/contatos/importar" },
  { id: "crm", phase: 2, name: "Credores e ficha única", status: "parcial", note: "Ficha com linha do tempo e pedido de não contato. Faltam gravações, resumos e documentos.", href: "/contatos" },
  { id: "funnel", phase: 2, name: "Funil de atendimento", status: "pronto", note: "11 etapas, arrastar e soltar, auditado.", href: "/funil" },
  { id: "camp", phase: 2, name: "Campanhas", status: "parcial", note: "Criar, selecionar público elegível, ativar/pausar/encerrar com travas. Falta worker e filas.", href: "/campanhas" },
  { id: "worker", phase: 2, name: "Worker e filas", status: "parcial", note: "Fila no Postgres (leases, retry com backoff, DLQ, idempotência) e worker Node com testes. Não está hospedado: depende de autorização de hospedagem. Sem Redis/BullMQ por ora." },
  // Fase 3: canais e inteligência
  { id: "voice", phase: 3, name: "Voz e telefonia SIP", status: "parcial", note: "Fila de voz com travas no banco, teste de registro SIP (Digest/UDP) e gateway em apps/voice testados com registrador falso. NÃO existe motor de chamadas (discagem, áudio, Cartesia, STT): sem ele nenhuma ligação é feita. Gateway ainda não hospedado." },
  { id: "wa", phase: 3, name: "WhatsApp (UAZAPI)", status: "parcial", note: "Cadastro de números no sistema, criação de instância, QR, teste e envio pelo worker implementados; não testados com conta real. Webhooks de recebimento pendentes." },
  { id: "mail", phase: 3, name: "E-mail (Resend, Instantly/Smartlead)", status: "parcial", note: "Envio pelo Resend via fila com idempotência implementado e testado com provedor simulado. Falta domínio verificado, webhooks de status e Instantly/Smartlead." },
  { id: "ai", phase: 3, name: "Lara (IA, memória e ferramentas)", status: "parcial", note: "Anthropic conectada e testada. Núcleo, simulador, auditoria e fila prontos; o simulador ainda NÃO foi rodado com a conta real e a resposta automática segue desligada. Resumo e sugestão para atendentes implementados (não verificados com a IA real)." },
  { id: "inbox", phase: 3, name: "Central de conversas", status: "parcial", note: "Caixa, humano/Lara e envio pela fila. Operadora só vê e age nas conversas dela; reatribuição só da supervisão, com motivo; dossiê, resumo da Lara e resposta sugerida (rascunho). Envio real depende dos canais." },
  { id: "dist", phase: 3, name: "Equipe e fila da vez (comissão)", status: "parcial", note: "Fila da vez com sorteio entre as de menor número de atendimentos, dono do credor mantido em todos os canais, pausa sem retroativo, falecido fora do rodízio, trilha de conferência. Testado no banco (rollback); falta teste com carga paralela e aviso sonoro/e-mail.", href: "/atendimento" },
  { id: "agenda", phase: 3, name: "Agenda e reuniões", status: "parcial", note: "Disponibilidade, horários livres, agendar/cancelar/reagendar sem conflito (testado no banco). Lembretes e Google Calendar pendentes." },
  { id: "kb", phase: 3, name: "Conhecimento, roteiros e Pergunte à Lara", status: "parcial", note: "Base com busca textual em português (sem vetores), publicação com aprovação, uso opcional pela Lara e consulta interna \"Pergunte à Lara\". Não validado com a Anthropic real; sem importação de arquivos (PDF/DOCX)." },
  { id: "reports", phase: 3, name: "Relatórios executivos (PDF/Excel)", status: "parcial", note: "6 relatórios (executivo, filas, proteção, IA, custos, auditoria) em tela, PDF e Excel, agregados e sem dados pessoais; cada geração é auditada. Sem envio agendado por e-mail; sem gráficos." },
];

// Nós do mapa de interligação: cada nó é pronto quando o que ele exige estiver realmente pronto.
export const FLOW = [
  { id: "base", label: "Base de credores", needs: "dados" },
  { id: "camp", label: "Campanhas", needs: "modulo:camp" },
  { id: "voz", label: "Voz + telefonia", needs: "int:cartesia,sip" },
  { id: "wa", label: "WhatsApp", needs: "int:uazapi" },
  { id: "mail", label: "E-mail", needs: "int:resend" },
  { id: "ia", label: "Lara (IA)", needs: "int:anthropic" },
  { id: "inbox", label: "Conversas", needs: "modulo:inbox" },
  { id: "agenda", label: "Agenda", needs: "modulo:agenda" },
  { id: "funil", label: "Funil", needs: "modulo:funnel" },
] as const;
