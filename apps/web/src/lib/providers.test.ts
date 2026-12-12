import { describe, it, expect, vi, afterEach } from "vitest";
import { providerById, PROVIDERS } from "./providers";

afterEach(() => vi.unstubAllGlobals());
const mockFetch = (status: number, body: any = {}) => vi.stubGlobal("fetch", vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body })));

describe("providers", () => {
  it("mensagem de erro não contém o segredo", async () => {
    mockFetch(401);
    const r = await providerById("anthropic")!.test!("sk-ant-SEGREDO123", {});
    expect(r.ok).toBe(false); expect(r.message).not.toContain("SEGREDO123"); expect(r.message).toContain("401");
  });
  it("anthropic lista modelos haiku disponíveis", async () => {
    mockFetch(200, { data: [{ id: "claude-haiku-5-5" }, { id: "claude-opus-5-5" }] });
    const r = await providerById("anthropic")!.test!("k", {});
    expect(r.ok).toBe(true); expect(r.message).toContain("claude-haiku-5-5");
  });
  it("resend conta domínios verificados", async () => {
    mockFetch(200, { data: [{ status: "verified" }, { status: "pending" }] });
    expect((await providerById("resend")!.test!("k", {})).message).toContain("verificados: 1");
  });
  it("uazapi rejeita subdomínio malicioso sem chamar a rede", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    for (const sub of ["evil.com/x", "a@b", "", "x".repeat(60), "../"]) expect((await providerById("uazapi")!.test!("k", { subdomain: sub })).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
  it("falha de rede vira erro legível", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("boom"); }));
    const r = await providerById("openai")!.test!("k", {});
    expect(r).toEqual({ ok: false, message: "falha de rede" });
  });
  it("SIP não finge teste", () => { expect(providerById("sip")!.test).toBeNull(); expect(PROVIDERS.length).toBeGreaterThan(5); });
});
