# Integrações – situação real

| Integração | Cadastro no sistema | Teste de conexão | Uso real | Situação |
|---|---|---|---|---|
| Anthropic | sim (Vault) | `GET /v1/models` | não usado ainda (Lara pendente) | sem chave salva |
| OpenAI | sim | `GET /v1/models` | contingência, pendente | sem chave |
| Cartesia | sim | `GET /voices` | voz pendente | sem chave |
| Resend | sim + remetente (from) | `GET /domains` | envio de e-mail pela fila (`POST /emails`, Idempotency-Key = id do job) – testado com provedor simulado | sem chave; sem domínio verificado |
| UAZAPI | servidor (subdomínio + admin token) + **número a número** em Números e SIP: criar instância (`/instance/init`), QR (`/instance/connect`), status, envio (`/send/text`) | `/instance/all`, `/instance/status` | envio pela fila – testado com provedor simulado | **endpoints não validados com conta real** |
| SIP (DirectCall/Vozio) | **linha a linha** em Números e SIP (servidor, porta, transporte, usuário, senha no Vault, canais) | **não existe** | nenhum | bloqueado até o worker de telefonia |
| Instantly / Smartlead / MillionVerifier | sim | sim | não usados | sem chaves |
| Google Workspace | não | – | – | aguardando autorização |

Regras: integração só pode ser ativada após teste bem-sucedido; linha só ativa após teste; nada aparece como "conectado" sem prova.
