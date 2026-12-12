// Cliente das funções do banco. O worker não possui chave de serviço: autentica cada chamada com a chave do worker (lwk_…).
export type Fetch = typeof fetch;
export type Cfg = { supabaseUrl: string; anonKey: string; workerKey: string };
export type Job = { id: string; queue: string; kind: string; payload: Record<string, unknown>; attempts: number; trace_id: string };

export function makeRpc(cfg: Cfg, f: Fetch = fetch) {
  return async function rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
    const r = await f(`${cfg.supabaseUrl}/rest/v1/rpc/${name}`, {
      method: "POST", headers: { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_key: cfg.workerKey, ...args }), signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new Error(`rpc ${name} falhou (HTTP ${r.status})`);   // não repete o corpo: pode conter dados
    const t = await r.text(); return (t ? JSON.parse(t) : null) as T;
  };
}
