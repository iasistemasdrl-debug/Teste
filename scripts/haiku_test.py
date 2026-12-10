import os, anthropic
key = os.environ.get("ANTHROPIC_API_KEY_TESTE") or os.environ.get("ANTHROPIC_API_KEY")
if not key:
    raise SystemExit("ERRO: ANTHROPIC_API_KEY_TESTE não definida nesta sessão (abra uma sessão nova após salvar a variável no ambiente).")
# Força o endpoint oficial (ignora ANTHROPIC_BASE_URL do ambiente)
client = anthropic.Anthropic(api_key=key, base_url="https://api.anthropic.com")
try:
    r = client.messages.create(model="claude-haiku-5-5", max_tokens=256,
        messages=[{"role": "user", "content": "Responda apenas: Homologação OK"}])
    print("id:", r.id); print("model:", r.model); print("stop_reason:", r.stop_reason)
    print("input_tokens:", r.usage.input_tokens, "output_tokens:", r.usage.output_tokens)
    print("texto:", "".join(b.text for b in r.content if b.type == "text"))
except anthropic.AuthenticationError as e: print("401 AuthenticationError:", e.message)
except anthropic.PermissionDeniedError as e: print("403 PermissionDenied:", e.message)
except anthropic.NotFoundError as e: print("404 NotFound (modelo indisponível?):", e.message)
except anthropic.RateLimitError as e: print("429 RateLimit:", e.message)
except anthropic.BadRequestError as e: print("400 BadRequest (crédito?):", e.message)
except anthropic.APIStatusError as e: print(e.status_code, e.message)
except anthropic.APIConnectionError as e: print("Erro de conexão:", e)
