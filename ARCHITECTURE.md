# Arquitetura – Projeto Lara | Reis Lobo – DRL

## Visão geral
- **apps/web** (Next.js 16 / React 19 / Tailwind 4, Vercel `gru1`): interface, ações de servidor, API de importação.
- **apps/worker** (Node 22, TypeScript): processo persistente que consome as filas e envia e-mail (Resend) e WhatsApp (UAZAPI). Sem chave de serviço: autentica cada chamada com uma **chave de worker** (`lwk_…`, guardada só como hash SHA-256) e fala apenas com funções `worker_*` do banco.
- **Supabase** (`lara-homologacao`, sa-east-1): Postgres + Auth + Vault. Multi-organização por `organization_id` + RLS; regras críticas em funções `SECURITY DEFINER` com checagem de papel.

## Fila (decisão registrada)
O prompt mestre cita Fastify + Redis/BullMQ. Redis não foi contratado, então a fila é a tabela `jobs` no Postgres:
`FOR UPDATE SKIP LOCKED`, **lease** com expiração (worker que cai devolve o job), **retry com backoff exponencial** só para falhas transitórias, **DLQ** (`dead`) após `max_attempts`, **idempotência** por `(organização, idempotency_key)`, resultado incerto não é repetido (`uncertain` → `dead` para revisão humana). `worker_precheck` revalida, imediatamente antes de cada envio: restrição do contato, disjuntores (organização/canal/fornecedor), integração ativa e linha disponível com limite diário. Migrar para BullMQ é possível sem mudar o contrato (`worker_claim/complete/fail`).
Fastify não é usado ainda (só `node:http` para `/health`); pode ser adotado quando houver rotas reais.

## Segredos
Integrações e linhas (token UAZAPI, senha SIP) ficam no **Supabase Vault**; leitura somente por RPC de administrador (auditada) ou pelo worker autenticado (auditada). Nunca em variável pública, localStorage ou log.

## Números e SIP
Tabela `channel_lines` (kind `whatsapp|sip`): cadastro por número dentro do sistema, `settings` sem segredo, `secret_id` → Vault, `status` (untested/connected/failed), `enabled` (só após teste conectado), `daily_limit`. Linha SIP não é ativável enquanto não existir teste de registro (worker de telefonia pendente).

## Hospedagem do worker (decisão: Supabase)
O worker roda como **Edge Function `worker`** (Deno) no próprio Supabase, gerada de `apps/worker/src` por `scripts/build-edge-worker.mjs` (mesma lógica testada). `pg_cron` chama a função a cada 30 s **somente quando há job vencido** (mais um sinal de vida a cada ~5 min); a autenticação é o hash SHA-256 da chave `supabase-edge` (a função compara com o hash da sua própria `WORKER_KEY`). Cada invocação processa lotes por até ~20 s: e-mail com concorrência 2 (limite do Resend), WhatsApp com concorrência 5, mas **ritmado por número** no banco (`min_interval_s`, reserva atômica via `FOR UPDATE SKIP LOCKED`) para evitar rajadas e bloqueios.
Desempenho: índices parciais para claim, por linha e por id do provedor; descarte de jobs concluídos com mais de 90 dias (cron diário); invocações sobrepostas são seguras (lease).
Limites conhecidos: tempo máximo por execução da Edge Function; voz SIP em tempo real exigirá processo contínuo (outra linguagem/host) — o contrato `worker_*` não muda, e `apps/worker` (Node) segue como alternativa.
Segredo necessário: `WORKER_KEY` nos segredos da função (valor gerado em Filas e worker, rótulo `supabase-edge`).

## Lara, base de conhecimento e relatórios
- IA: fila `ai` no mesmo worker; a resposta vira mensagem `queued` e passa pelo envio normal (nenhum caminho novo de envio). Guardrails determinísticos antes e depois do modelo; falha da IA → humano. Auditor independente grava `ai_evaluations`.
- Conhecimento: `kb_documents` com `tsvector` português (GIN); `_kb_search` interna (OR entre termos, só publicados); a chave da Anthropic só chega ao servidor Next via RPC com checagem de perfil.
- Relatórios: `report_data` (SECURITY DEFINER, agregados) → `report-files.ts` (exceljs, pdf-lib) → `/api/relatorios`.
- O núcleo da Lara é copiado de `apps/worker/src/lara` para `apps/web/src/lib/lara-gen` por `scripts/sync-lara.mjs` (a Vercel só vê `apps/web`).
