# Gateway de telefonia (voz/SIP)

Processo **sempre ligado** (não roda na Vercel nem em Edge Function: precisa de UDP/SIP e, no futuro, RTP/áudio).
Autentica no Supabase só com a **chave de worker** (`lwk_…`) — nunca com chave de serviço.

## O que já funciona (testado com um registrador SIP falso local)
- **Teste de registro SIP** (`sip.test`): REGISTER + autenticação Digest MD5 sobre UDP, remove o registro em seguida e grava o resultado da linha (`connected`/`failed`). Uma linha SIP só pode ser **ativada** depois de um teste aprovado.
- **Fila de voz** (`call.dial`): reclama o job, o banco revalida tudo (contato com restrição, disjuntores, janela de horário da campanha em Brasília, campanha ativa, linha conectada, limite diário, canais simultâneos, ritmo) e só então devolve os dados para discar.
- Ligação com resultado incerto (queda do gateway no meio) **nunca é rediscada automaticamente**.
- Pedido de não contato durante a ligação (`outcome: optout`) restringe o contato em todos os canais.
- Sem tentativas além de `max_attempts` da campanha; sem atendimento reagenda para 2 h depois.

## O que NÃO existe ainda
- **Motor de chamadas** (`VoiceEngine` em `src/process.ts`): discar de verdade, áudio/RTP, voz da Lara (Cartesia), reconhecimento de fala, conversa. Sem motor, o gateway **adia** os jobs `call.dial` (não disca). Falta decidir/contratar o provedor de telefonia e validar a API real; nada disso foi feito nem testado.
- Transportes TCP/TLS no teste de registro (só UDP).

## Variáveis
`SUPABASE_URL`, `SUPABASE_ANON_KEY` (chave publicável), `WORKER_KEY` (crie em **/fila** com o rótulo `voice-gateway`), opcionais `PORT` (8080), `POLL_MS` (5000), `VOICE_CONCURRENCY` (2). `GET /health` mostra o último ciclo.

## Rodar
```
pnpm --filter voice start         # local
docker build -f apps/voice/Dockerfile -t lara-voice . && docker run --env-file .env -p 8080:8080 lara-voice
```
Hospedagem (Fly.io, Railway ou VPS) é uma decisão sua e tem custo; nada foi contratado. O servidor precisa de IP de saída liberado pela operadora SIP, se ela exigir.
