# PROJECT_STATUS — Lara | Reis Lobo (atualizado 12/12/2026)

## Infraestrutura
- Supabase `lara-homologacao` (sa-east-1) criado do zero; nenhum projeto pré-existente foi tocado.
- Migrations versionadas em `supabase/migrations` (fundação, operação/proteção, hardening) — aplicadas.
- Vercel: BLOQUEADO — a criação do projeto foi recusada (402, saldo em atraso na equipe). Requer ação do usuário (pagamento).
- Repositório: GitHub `iasistemasdrl-debug/teste` (Gitea não está acessível a esta sessão).

## Implementado e verificado (build)
- Schema multi-organização com RLS, auditoria imutável, supressão de contato, anti dupla-reserva (exclusion constraint), idempotência (unique), botão de emergência (RPC `emergency_stop`).
- Portal Next.js: login, dashboard (contagens reais), Monitoramento e Proteção, incidentes, contatos (lista), auditoria, integrações (catálogo, tudo "não configurado").

## Atualização (12/12, noite)
- Vercel: projeto `lara-web` no ar (https://lara-web-gamma.vercel.app) com a PRIMEIRA versão. As versões abaixo estão no repositório mas AINDA NÃO publicadas (deploy inline de arquivos grandes não é confiável; falta ligar o GitHub à Vercel).
- Novo no código (testado por vitest, 9 testes; sem teste ponta a ponta contra o banco): importação CSV/TXT (mapeamento de colunas, relatório prévio, origem/autorização, nunca reativa restrição), funil Kanban com auditoria, `log_audit`, `move_contact_stage`, cache de contexto, `vercel.json` com região gru1.
- Banco: migration 4 aplicada (funil + auditoria controlada). Usuário master_admin criado.
- Resend (conta existente): 0 domínios verificados; plano gratuito 100/dia. Sem domínio verificado não há envio real.

## Não implementado ainda (honesto)
Importação de bases, campanhas/filas (worker), conversas, funil, agenda, IA, voz/telefonia, WhatsApp, e-mail, base de conhecimento, relatórios, MFA, testes automatizados.

## Bloqueios
- Nenhuma credencial de fornecedor (Anthropic, Cartesia, SIP, UAZAPI etc.) disponível.
- Nenhum usuário/organização criado ainda (precisa de primeiro admin).
- Campanhas reais dependem de validação jurídica e origem da base.

## Atualização (12/12, noite 2)
- Novo: Painel de Implantação (/implantacao) com mapa de interligação e estado real das ferramentas; Controle do fluxo (/controle) com disjuntores por canal/fornecedor (parar: supervisor; retomar: admin + motivo); Custos e orçamento (/custos, alerta 80%); Campanhas (criar, público elegível, ativar com travas); Ficha do contato com linha do tempo e pedido de não contato; Integrações com teste REAL de conexão (Anthropic, OpenAI, Cartesia, Resend, Instantly, Smartlead, MillionVerifier, UAZAPI) e segredos no Supabase Vault.
- Migrations 5 e 6 aplicadas. 15 testes vitest passando.
- Não verificado em produção: endpoints de teste de Cartesia, Instantly, Smartlead, MillionVerifier e UAZAPI foram escritos pela documentação pública e ainda não foram exercitados com chaves reais; o resultado do teste mostra o HTTP real.
- Pendente: worker/filas, voz/SIP, WhatsApp, e-mail, IA, conversas, agenda, conhecimento, relatórios, MFA.

## Central de conversas e Agenda (migration 07)
Status: **parcial** — telas e regras no banco prontas; envio real, resposta da Lara e lembretes dependem de canais/IA (pendentes).
Evidência (teste SQL em transação revertida, 14/14): horários livres; agendamento; contato → "reuniao_marcada"; dupla reserva bloqueada; horário fora da grade bloqueado; reagendamento libera horário antigo; cancelamento devolve etapa; resposta humana entra na fila e muda modo para humano; volta para Lara; envio bloqueado com disjuntor de canal aberto; nota interna permitida; envio e agendamento bloqueados para pessoa com restrição.
Não verificado: interface em navegador real, fluxo ponta a ponta autenticado.

## Worker, filas, e-mail (Resend) e cadastro de números/SIP (migration 08)
Status: **parcial** — implementado e testado com provedores simulados; nada enviado de verdade; worker não hospedado.
Evidência SQL (transação revertida, 14/14): gatilho cria job ao enfileirar mensagem; claim com lease; precheck devolve envio; falha transitória reagenda com backoff; restrição de contato entre fila e envio bloqueia; disjuntor aberto adia; conclusão marca mensagem "sent"; chave de worker inválida rejeitada; após esgotar tentativas vai para DLQ; enqueue duplicado ignorado; ativar linha sem teste bloqueado; token da linha lido do Vault e ausente das colunas visíveis.
Evidência de código: 9 testes do worker (idempotency key, bloqueio/adiamento sem HTTP, 5xx transitório, 401 definitivo, WhatsApp incerto não repete, SSRF por subdomínio) + 4 testes UAZAPI; build ok.
Não verificado: endpoints reais da UAZAPI e do Resend com credenciais; interface em navegador; worker rodando contra o banco real; webhooks de status/recebimento.
Documentos: ARCHITECTURE.md e INTEGRATIONS.md criados.

## Webhooks de entrada e troca/recuperação de senha (migration 09)
Status: **parcial** — implementado e testado com eventos simulados; nenhum webhook real registrado nos provedores.
Webhooks: `/api/webhooks/resend` e `/api/webhooks/uazapi?org=…&t=…` (token por organização/fornecedor, só hash no banco; idempotência por `provider_webhook_events`). Resend: entregue, rejeitado (e-mail inválido + métrica), reclamação (restringe o contato em todos os canais; 3 reclamações/24 h abrem o disjuntor de e-mail e criam incidente). UAZAPI: mensagem recebida entra na conversa; pedido de não contato ("PARE", "não quero mais receber"…) restringe o contato e cancela a fila da campanha; status de entrega.
Evidência SQL (13/13, revertido): entrega atualiza mensagem; duplicado ignorado; token errado e token de outro fornecedor rejeitados; inbound gravado; opt-out → do_not_contact + envio bloqueado; telefone desconhecido não cria contato; bounce invalida e-mail; 3 reclamações → disjuntor aberto + incidente; texto e telefone não ficam no registro bruto.
Evidência de código: 32 testes web (detecção de opt-out com falsos positivos/negativos, parsers, handler: 401/400/413/500) + 9 worker; build ok.
Senha: `/conta` (exige senha atual; política 12+ caracteres com letras e números), `/recuperar` (resposta igual exista ou não o e-mail), `/auth/callback` (recuperação dispensa a senha atual por 10 min).
Não verificado: formato real dos eventos da UAZAPI; assinatura Svix do Resend (usamos token na URL; não há verificação de assinatura); envio do e-mail de recuperação — o **Site URL / Redirect URLs do Supabase Auth precisam ser ajustados no painel** para https://lara-web-gamma.vercel.app, senão o link aponta para o endereço padrão.

## Worker no Supabase + desempenho (migration 10)
Status: **parcial** — função implantada e alcançável (503 "WORKER_KEY não configurada" confirmado via pg_net); **aguardando a chave** (segredo `WORKER_KEY`) para rodar de fato.
Evidência: ritmo por número testado no banco (1ª mensagem envia; 2ª no mesmo instante adia 10 s; após o intervalo envia); cron `lara-worker` e `lara-purge-jobs` agendados; 11 testes do worker (incluindo runBatch: esvazia fila, heartbeat, não gira em falso quando tudo é adiado); build ok.
Não verificado: execução ponta a ponta da função com a chave; carga (nenhum teste de 15k mensagens); tempo real de cada lote.

## Lara: IA, simulador e auditoria (migration 11)
Status: **parcial** — implementado e testado com provedor de IA simulado; **nunca rodou contra a Anthropic real** (sem chave salva).
Núcleo (apps/worker/src/lara): guardrails determinísticos de entrada (pedido de parar, falecido, humano, irritação) e de saída (promessa, opinião jurídica, coleta excessiva, finge ser humano, sem identificação); qualquer falha da IA → encaminha para humano; auditor com 7 critérios (soma 100) e tetos determinísticos; simulador com 9 cenários sintéticos; versões de prompt com portão (9/9 cenários ou justificativa ≥15 caracteres auditada).
Telas: `/lara` (prompt, simulador, publicação, configuração; resposta automática DESLIGADA por padrão) e `/lara/auditoria` (revisão humana).
Evidência: 17/17 testes SQL (revertidos): portão de publicação, rollback, autoreply bloqueado sem pré-requisitos, gatilho cria job `ai.reply`, handoff muda para humano, opt-out restringe o contato e não envia, humano que já respondeu → ignora. 33 testes do worker.
Permissões testadas com usuário `operator`: não salva prompt, não altera configuração, não lê chave, não publica, não vê avaliações.
Não verificado: respostas reais do modelo; custo/latência reais; páginas em navegador.

## Base de conhecimento e "Pergunte à Lara" (migration 12)
Status: **parcial**. Busca textual em português (Postgres), sem vetores. Só documentos publicados; editar publicado → rascunho. Documento só entra nas respostas aos contatos se marcado "liberado para a Lara"; trechos entram no prompt como dados delimitados, e os ids usados ficam na auditoria (`secret.read`). "Pergunte à Lara" (`/conhecimento/pergunte`) responde só com as fontes e cita; perguntas ficam em `kb_questions`.
Evidência SQL (revertida): rascunho fora da busca; publicado entra; filtro "só Lara"; edição despublica; operador não salva nem publica. Teste de unidade do prompt com fontes.
Não verificado: qualidade das respostas com a IA real; importação de PDF/DOCX não existe.

## Relatórios em PDF e Excel (migration 13)
Status: **parcial**. `/relatorios` (tela) e `/api/relatorios?kind&fmt&de&ate` (PDF A4 paisagem e XLSX com uma aba por seção). Seis relatórios: executivo, filas, proteção, IA, custos (admin/financeiro), auditoria (admin). Dados agregados por RPC `report_data` (sem nomes, telefones, e-mails ou documentos), período máx. 366 dias, perfil verificado no banco, cada geração auditada.
Evidência: os 6 relatórios executam no banco real (poucos dados reais ainda; seções vazias mostram "Sem dados no período"); perfil operator bloqueado; período inválido bloqueado; testes de arquivo (XLSX relido, PDF multipágina com caracteres fora do WinAnsi); PDF renderizado e conferido visualmente.
Não verificado: download autenticado no navegador; volume grande; envio agendado por e-mail (não existe).

## Segurança (migration 14) — advisor rodado após as migrations 8–13
Corrigido: funções de gatilho não são mais chamáveis via API; `_rep_sec` com search_path fixo (gatilho de envio retestado).
Restam avisos conhecidos: funções SECURITY DEFINER executáveis por `authenticated` (cada uma valida perfil internamente) e por `anon` (`worker_*` e `webhook_ingest`, que exigem chave/token); `log_audit` aceita qualquer membro (o autor registrado é sempre o próprio usuário); `pg_net` no schema public; **proteção contra senhas vazadas desligada (ação sua no painel Auth)**.

## Importação de PDF e DOCX para a base de conhecimento
Status: **parcial**. `/api/conhecimento/importar` (até 4 MB, limite da Vercel): confere o tipo pelo conteúdo (não pela extensão), extrai o texto (unpdf / mammoth), limita DOCX descompactado (zip bomb) e PDF a 300 páginas, divide em partes ≤ 18 mil caracteres e grava **rascunhos** (só valem depois de revisados e publicados; o arquivo original não é guardado). Perfis: admin, supervisor, advogado.
Evidência: 5 testes com PDF e DOCX gerados (acentos, PDF sem texto → erro claro "sem OCR", formato falso, zip que não é DOCX, arquivo grande, divisão em partes); build ok.
Não verificado: upload pelo navegador; PDFs/DOCX reais complexos (tabelas e imagens são ignoradas); sem OCR para PDF escaneado.

## Voz/SIP (migration 15 + apps/voice)
Status: **parcial** — contrato, travas e teste de registro prontos; **nenhuma ligação real é possível** (falta o motor de chamadas) e o gateway ainda não está hospedado.
Banco (testado, 100% revertido): enfileirar ligação (supervisor+; recusa contato restrito, duplicado na mesma hora ignorado); precheck revalida restrição, disjuntor, campanha ativa, janela de horário (Brasília), linha SIP conectada/ativa, limite diário, canais simultâneos e ritmo (2ª ligação no mesmo instante adia 15 s; campanha com janela fechada adia); ligação concluída grava resultado; sem atendimento reagenda e esgota em `max_attempts`; **reentrega após queda não rediscar** (resultado incerto → bloqueio); pedido de não contato na ligação restringe o contato; operador não enfileira nem testa linha; teste de registro marca a linha como falha e a desativa.
Gateway (apps/voice, 9 testes): REGISTER + Digest MD5 sobre UDP contra registrador falso (aceita senha certa e desfaz o registro; recusa senha errada sem vazar a senha; timeout; TCP/TLS não suportados), fila de voz, sem motor → adia sem discar.
Não verificado: registro contra uma operadora/provedor SIP real; hospedagem (Fly/Railway/VPS — decisão e custo seus); Dockerfile não foi construído; qualquer áudio, Cartesia, reconhecimento de fala ou conversa por voz.

## Distribuição para atendentes comissionadas (fila da vez) — migração 16
- **Implementado e testado no banco (rollback):** fila da vez (menor número de recebidos entre as disponíveis, empate sorteado; 9 repasses entre 3 atendentes = 3 cada, e nenhum bloco de 3 repete atendente); pausada não recebe; ao voltar não recebe "retroativo"; credor já atendido volta para a mesma atendente sem gastar a vez; titular possivelmente falecido fica fora do rodízio (supervisão); conversa sem atendente disponível fica "aguardando" e é distribuída quando alguém fica disponível; operadora só vê/age em conversas atribuídas a ela e não reatribui; reatribuição só supervisão, com motivo (≥10 caracteres), na trilha de comissão e na auditoria.
- **Tela:** /atendimento (Meus credores + Disponível/Pausa; para supervisão: painel de transparência do mês, incluir/remover da fila, distribuir em espera, últimas distribuições).
- **Não verificado:** telas no navegador; concorrência real com chamadas paralelas (há trava por organização, mas não foi exercitada em paralelo); notificação sonora/e-mail às atendentes (não implementada).
- **Regras assumidas (confirmar com a DRL):** dono anterior vence a fila; supervisora pode reatribuir com motivo; ninguém é redistribuído por demora (evita "roubar" comissão).

## Equipe, identidade e ligações (migração 17) — adequação ao mockup
- **Implementado e testado no banco (rollback):** criar pessoa (login por e-mail/senha, senha provisória gerada no servidor e mostrada uma vez), perfil/área/responsabilidade/agenda Google (e-mail), ativar/desativar (desativada sai da fila e é bloqueada no login), proteção do último administrador principal e contra auto-rebaixamento, identidade da assessoria (nome, nome curto, WhatsApp oficial, parceiro, domínio). Operadora não cria/lista pessoas.
- **Telas:** /equipe, /identidade, /ligacoes (lista real de `calls`; sem transcrição/áudio de demonstração).
- **Comparação com o mockup (12 áreas):** dashboard, campanhas, credores, conversas, funil, agenda, números, base de conhecimento/roteiro, configurações = existem (alguns parciais); equipe = novo; ligações = lista real, **sem ligações até haver motor de chamadas**; e-mail (caixas, Resend) = parcial (integração Resend conectada; sem tela de caixas); simulador "Simular uma resposta" = Lara/simulador existentes.
- **Não verificado:** telas no navegador; envio do link de nova senha por e-mail (depende do SMTP do Supabase Auth).

## Roteamento coerente por contato + resumo e resposta sugerida da Lara (migrações 18–19)
- **Regra:** o credor tem UMA responsável (contacts.assigned_to). Qualquer retorno — ligação com interesse/retorno/pedido de atendente, resposta no WhatsApp ou e-mail recebido — vai para ela, direto (sem passar pela Lara), com aviso na conversa e registro na trilha de comissão. Sem responsável: fila da vez.
- **Dossiê completo** (/conversas, "Histórico completo do credor"): dados do precatório, campanhas, ligações com resultado/duração e as conversas dos OUTROS canais. A atendente só vê o dossiê do credor dela.
- **Resumo da Lara + resposta sugerida:** gerado ao abrir a conversa e atualizado quando entra mensagem/ligação nova (limite de 1 por 45 s); não envia telefone, e-mail nem documento à IA; a sugestão passa pelo verificador (promessa/opinião jurídica etc.; se reprovar, é removida) e NUNCA é enviada sozinha: vira rascunho no campo de resposta.
- **Testado no banco (rollback):** ligação "interessado" → conversa de voz humana com dona; WhatsApp do mesmo credor → mesma dona, sem job da Lara (também com autoreply ligado); e-mail recebido via evento → mesma dona; dossiê com 1 ligação e 3 canais; outra atendente é barrada; com autoreply ligado e SEM dona, a Lara responde normalmente. Testes unitários: 46 (resumo, sugestão segura, e-mail recebido).
- **Não verificado:** geração real do resumo com a Anthropic (depende da chave/ conta); evento `email.received` do Resend e entrega do corpo do e-mail (o sistema registra remetente/assunto, não o texto — precisa configurar recebimento no Resend); ligações reais (sem motor de chamadas).

## Quadro final desta etapa (12–13/12/2026) — situação por módulo, com evidência
| Módulo | Situação | Evidência / o que falta |
|---|---|---|
| Banco, RLS, auditoria, cofre (Vault) | implementado e testado | 20 migrações; testes em transação revertida; advisor de segurança revisado (funções do painel sem acesso anônimo) |
| Integrações Anthropic, Cartesia, OpenAI, UAZAPI, Resend | conectadas (teste real de conexão passou) | só conexão da conta; nenhum envio/recebimento real exercitado |
| Fila, worker (Edge Function), cron | implementado e testado | sem teste de carga de 15 mil com a Lara real |
| Lara (IA), simulador, auditoria, base de conhecimento, relatórios | implementado | simulador AINDA NÃO rodado com a conta real; autoresposta desligada |
| Equipe, fila da vez, roteamento por contato, resumo/sugestão | implementado e testado no banco | telas nunca abertas por mim no navegador; sem teste de concorrência paralela; resumo real não verificado |
| WhatsApp | pendente de cadastro | nenhum número cadastrado; webhook do Orkesio a configurar pelo cliente |
| E-mail | parcial | falta domínio verificado e recebimento (corpo do e-mail) no Resend |
| Voz/SIP | **bloqueado** | linha SIP cadastrada; falta liberação de IP na operadora, gateway no ar (Dockerfile/fly.toml prontos, build não executado) e o motor de chamadas (não existe) |
| MFA, convite por e-mail, alertas 50/75/90/100% de orçamento, trace_id ponta a ponta, provedor OpenAI de contingência no worker, contratos/documentos, painel executivo | pendente | não implementados |

## Humanização e inteligência da Lara (13/12)
- **Causa dos 0/9 no simulador:** (1) o auditor (juiz) tinha limite de 900 tokens e devolvia JSON truncado em conversas longas → nota 0 "auditor não devolveu avaliação completa"; limite subiu para 2500 e a instrução pede evidências curtas. (2) respostas do modelo que tocavam uma regra dos guardrails eram trocadas direto pelo encaminhamento robótico; agora há **uma correção automática** (a Lara reescreve com a regra violada indicada) antes do fallback, e o texto bloqueado + regras violadas aparecem na transcrição.
- Prompt **v2 "Humanizada"** salvo como *rascunho* (não publicado; autoatendimento segue desligado). Base de conhecimento recebeu 5 documentos genéricos em *rascunho* para aprovação humana (sem valores/prazos/afirmações jurídicas).
- **Pergunte à Lara** ganhou o modo "Apoio de abordagem" (plano SWOT, abertura, perguntas, objeções, o que não dizer, próximo passo), com checagem dos guardrails.
- Testes: worker 35/35, web 46/46, build ok. **Não verificado:** novo resultado do simulador (só roda no painel com a chave do servidor) e qualidade real das respostas da IA.

## Nome do credor na Lara (13/12)
- `worker_ai_context` passa `contact_name`; o worker usa só o primeiro nome (apenas letras, 2–20, capitalizado) e instrui o uso natural. Migração 21 aplicada no banco; testes do worker 37/37.
- **Pendente:** reimplantar a Edge Function `worker` (arquivo gerado já atualizado no repositório) — a versão em produção (v4) ignora o campo. Sem efeito prático enquanto o autoatendimento estiver desligado. O simulador usa cenários sintéticos sem nome.
