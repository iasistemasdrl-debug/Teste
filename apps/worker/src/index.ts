import { createServer } from "node:http";
import { makeRpc } from "./rpc";
import { processQueue } from "./process";

const need = (n: string) => { const v = process.env[n]; if (!v) { console.error(`variável ${n} ausente`); process.exit(1); } return v; };
const cfg = { supabaseUrl: need("SUPABASE_URL"), anonKey: need("SUPABASE_ANON_KEY"), workerKey: need("WORKER_KEY") };
const rpc = makeRpc(cfg);
let last = { at: "", ok: true };
let stop = false;

async function tick() {
  try {
    for (const q of ["email", "whatsapp"] as const) await processQueue(rpc, fetch, q);
    await rpc("worker_heartbeat", { p_info: { version: "0.1.0", node: process.version } });
    last = { at: new Date().toISOString(), ok: true };
  } catch (e) { last = { at: new Date().toISOString(), ok: false }; console.error(JSON.stringify({ level: "error", msg: e instanceof Error ? e.message : "erro" })); }
}
(async () => { while (!stop) { await tick(); await new Promise((r) => setTimeout(r, Number(process.env.POLL_MS ?? 5000))); } })();
createServer((req, res) => { res.writeHead(req.url === "/health" ? 200 : 404, { "content-type": "application/json" }); res.end(JSON.stringify(last)); }).listen(Number(process.env.PORT ?? 8080));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { stop = true; setTimeout(() => process.exit(0), 500); });   // jobs em andamento voltam pelo lease
