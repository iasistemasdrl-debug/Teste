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
