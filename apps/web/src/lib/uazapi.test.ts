import { describe, it, expect, vi } from "vitest";
import { parseConnected, createInstance, lineStatus, connectInstance } from "./uazapi";
const res = (b: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(b), { status })) as unknown as typeof fetch;
describe("uazapi", () => {
  it("interpreta status", () => { expect(parseConnected({ instance: { status: "connected" } })).toBe(true); expect(parseConnected({ status: { connected: true } })).toBe(true); expect(parseConnected({ instance: { status: "disconnected" } })).toBe(false); expect(parseConnected(null)).toBe(false); });
  it("subdomínio inválido não chama a rede", async () => { const f = res({}); expect((await lineStatus("a.b/c", "t", f)).ok).toBe(false); expect(f).not.toHaveBeenCalled(); });
  it("cria instância e devolve token; recusa vira mensagem sem segredo", async () => {
    expect(await createInstance("minha", "adm", "L1", res({ token: "tk" }))).toEqual({ ok: true, token: "tk" });
    const bad = await createInstance("minha", "adm-secreto", "L1", res({}, 401)); expect(bad.ok).toBe(false); expect(JSON.stringify(bad)).not.toContain("adm-secreto");
  });
  it("conectar devolve QR", async () => { const r = await connectInstance("minha", "t", "+5511999990000", res({ instance: { qrcode: "data:image/png;base64,xx", paircode: "ABCD" } })); expect(r).toMatchObject({ ok: true, qr: "data:image/png;base64,xx", pair: "ABCD" }); });
});
