// GERADO por scripts/sync-lara.mjs a partir de apps/worker/src/lara/provider.ts — não edite aqui.
// Interface de IA (AIProvider). Hoje: Anthropic. A contingência (OpenAI) entra implementando a mesma interface.
export type Msg = { role: "user" | "assistant"; content: string };
export type Completion = { text: string; inTok: number; outTok: number; ms: number };
export interface AIProvider { name: string; model: string; complete(a: { system: string; messages: Msg[]; maxTokens?: number }): Promise<Completion> }

export function anthropicProvider(apiKey: string, model: string, f: typeof fetch = fetch): AIProvider {
  return {
    name: "anthropic", model,
    async complete({ system, messages, maxTokens = 400 }) {
      const t0 = Date.now();
      const r = await f("https://api.anthropic.com/v1/messages", {
        method: "POST", signal: AbortSignal.timeout(25_000),
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model, max_tokens: maxTokens, system, messages }),
      });
      if (!r.ok) throw new Error(`Anthropic HTTP ${r.status}`);       // sem repetir o corpo
      const b = (await r.json()) as { content?: { type: string; text?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } };
      const text = (b.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
      return { text, inTok: b.usage?.input_tokens ?? 0, outTok: b.usage?.output_tokens ?? 0, ms: Date.now() - t0 };
    },
  };
}
