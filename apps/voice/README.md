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

## Deploy no Fly.io (passo a passo)
1. Instale o `flyctl` e entre: `fly auth login`.
2. Na raiz do repositório: `fly apps create lara-voice-drl` (ou outro nome; ajuste `app` em `apps/voice/fly.toml`).
3. Segredos (nunca no código): `fly secrets set -a lara-voice-drl SUPABASE_URL=https://edtemooekymhexhmotps.supabase.co SUPABASE_ANON_KEY=<chave publicável> WORKER_KEY=<lwk_… criada em /fila com o rótulo voice-gateway>`
4. Deploy: `fly deploy --config apps/voice/fly.toml --dockerfile apps/voice/Dockerfile`
5. IP de saída fixo (para a operadora liberar): `fly ips allocate-egress -a lara-voice-drl` e cadastre o IP mostrado no painel da DirectCall, se ela exigir liberação por IP.
6. Confira: `fly logs -a lara-voice-drl` e, em **/numeros**, o aviso de gateway ativo. Depois clique em "Testar registro".
Validado aqui: instalação com lockfile congelado, typecheck e partida do processo (sai com mensagem clara sem variáveis). O build da imagem Docker e o deploy no Fly **não** foram executados.
