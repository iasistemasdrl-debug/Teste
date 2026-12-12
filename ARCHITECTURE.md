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

## Hospedagem do worker
**Pendente de autorização** (nada contratado). Opções: container em Railway/Fly/VPS. Variáveis: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `WORKER_KEY`, opcional `POLL_MS`, `PORT`.
