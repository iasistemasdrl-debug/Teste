import { createServer } from "node:http";
import { makeRpc } from "./rpc";
import { processVoice, type VoiceEngine } from "./process";

const need = (n: string) => { const v = process.env[n]; if (!v) { console.error(`variável ${n} ausente`); process.exit(1); } return v; };
const rpc = makeRpc({ supabaseUrl: need("SUPABASE_URL"), anonKey: need("SUPABASE_ANON_KEY"), workerKey: need("WORKER_KEY") });
// Nenhum motor de chamadas real foi implementado ainda: sem ele o gateway só executa testes de registro SIP e adia ligações.
const engine: VoiceEngine | null = null;
let last = { at: "", ok: true, engine: engine ? (engine as VoiceEngine).name : "nenhum" };
let stop = false;

async function tick() {
  try {
    await processVoice({ rpc, engine, concurrency: Number(process.env.VOICE_CONCURRENCY ?? 2) });
    await rpc("worker_heartbeat", { p_info: { runtime: "voice-gateway", engine: last.engine, node: process.version } });
    last = { ...last, at: new Date().toISOString(), ok: true };
  } catch (e) { last = { ...last, at: new Date().toISOString(), ok: false }; console.error(JSON.stringify({ level: "error", msg: e instanceof Error ? e.message : "erro" })); }
}
(async () => { while (!stop) { await tick(); await new Promise((r) => setTimeout(r, Number(process.env.POLL_MS ?? 5000))); } })();
createServer((req, res) => { res.writeHead(req.url === "/health" ? 200 : 404, { "content-type": "application/json" }); res.end(JSON.stringify(last)); }).listen(Number(process.env.PORT ?? 8080));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { stop = true; setTimeout(() => process.exit(0), 500); });
