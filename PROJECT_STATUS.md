# PROJECT_STATUS — Lara | Reis Lobo (atualizado 12/12/2026)

## Infraestrutura
- Supabase `lara-homologacao` (sa-east-1) criado do zero; nenhum projeto pré-existente foi tocado.
- Migrations versionadas em `supabase/migrations` (fundação, operação/proteção, hardening) — aplicadas.
- Vercel: BLOQUEADO — a criação do projeto foi recusada (402, saldo em atraso na equipe). Requer ação do usuário (pagamento).
- Repositório: GitHub `iasistemasdrl-debug/teste` (Gitea não está acessível a esta sessão).

## Implementado e verificado (build)
- Schema multi-organização com RLS, auditoria imutável, supressão de contato, anti dupla-reserva (exclusion constraint), idempotência (unique), botão de emergência (RPC `emergency_stop`).
- Portal Next.js: login, dashboard (contagens reais), Monitoramento e Proteção, incidentes, contatos (lista), auditoria, integrações (catálogo, tudo "não configurado").

## Não implementado ainda (honesto)
Importação de bases, campanhas/filas (worker), conversas, funil, agenda, IA, voz/telefonia, WhatsApp, e-mail, base de conhecimento, relatórios, MFA, testes automatizados.

## Bloqueios
- Nenhuma credencial de fornecedor (Anthropic, Cartesia, SIP, UAZAPI etc.) disponível.
- Nenhum usuário/organização criado ainda (precisa de primeiro admin).
- Campanhas reais dependem de validação jurídica e origem da base.
