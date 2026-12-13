import { describe, it, expect, vi } from "vitest";
import { isOptOut, parseResend, parseUazapi } from "./webhooks";
import { handleWebhook } from "./webhook-route";

describe("opt-out", () => {
  it("detecta pedidos", () => { for (const t of ["PARE", "Sair", "não quero mais receber mensagens", "Nao me ligue mais", "pare de me enviar", "quero remover meu número", "stop"]) expect(isOptOut(t), t).toBe(true); });
  it("não dispara em conversa normal", () => { for (const t of ["Bom dia, tenho interesse", "Pode me ligar amanhã?", "qual o valor do meu precatório", "sim", ""]) expect(isOptOut(t), t).toBe(false); });
});
describe("parseResend", () => {
  it("normaliza entrega, bounce e reclamação", () => {
    expect(parseResend({ type: "email.delivered", data: { email_id: "e1", to: ["A@x.com"] } }, "msg_1")).toMatchObject({ kind: "email.delivered", event_id: "resend:msg_1", provider_message_id: "e1", to: "a@x.com" });
    expect(parseResend({ type: "email.complained", data: { email_id: "e1", to: ["a@x.com"] } })?.email_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(parseResend({ type: "email.opened", data: {} })).toBeNull();
  });
  it("sem svix-id gera id determinístico (dedupe)", () => { const a = parseResend({ type: "email.bounced", data: { email_id: "e", to: "a@x.com" } }), b = parseResend({ type: "email.bounced", data: { email_id: "e", to: "a@x.com" } }); expect(a!.event_id).toBe(b!.event_id); });
});
describe("parseUazapi", () => {
  it("mensagem recebida vira wa.inbound com telefone E.164 e hash", () => {
    const e = parseUazapi({ EventType: "messages", message: { messageid: "m1", fromMe: false, sender: "5511999990000@s.whatsapp.net", text: "PARE" } });
    expect(e).toMatchObject({ kind: "wa.inbound", phone: "+5511999990000", optout: true, event_id: "uazapi:m1" }); expect(e!.phone_hash).toMatch(/^[0-9a-f]{64}$/);
  });
  it("ignora eco das nossas mensagens e telefone inválido", () => {
    expect(parseUazapi({ EventType: "messages", message: { messageid: "m1", fromMe: true, sender: "5511999990000@s.whatsapp.net", text: "oi" } })).toBeNull();
    expect(parseUazapi({ EventType: "messages", message: { messageid: "m1", sender: "123@s.whatsapp.net", text: "oi" } })).toBeNull();
  });
  it("status de entrega", () => { expect(parseUazapi({ EventType: "messages_update", event: { MessageIDs: ["m9"], Type: "Delivered" } })).toMatchObject({ kind: "wa.status", status: "delivered", provider_message_id: "m9" }); });
});
describe("handleWebhook", () => {
  const org = "11111111-1111-4111-8111-111111111111", tok = "lwh_" + "a".repeat(48);
  const mk = (qs: string, body: unknown) => new Request(`https://x/api/webhooks/resend?${qs}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
  const parse = () => ({ kind: "email.delivered", event_id: "e" });
  it("rejeita sem token/org", async () => { expect((await handleWebhook(mk("org=x&t=y", {}), "resend", parse)).status).toBe(401); });
  it("rejeita JSON inválido e corpo grande", async () => { expect((await handleWebhook(mk(`org=${org}&t=${tok}`, "{x"), "resend", parse)).status).toBe(400); expect((await handleWebhook(mk(`org=${org}&t=${tok}`, "a".repeat(300_000)), "resend", parse)).status).toBe(413); });
  it("evento não usado é confirmado sem chamar o banco", async () => { const f = vi.fn(); expect((await handleWebhook(mk(`org=${org}&t=${tok}`, {}), "resend", () => null, f as any)).status).toBe(200); expect(f).not.toHaveBeenCalled(); });
  it("token recusado pelo banco -> 401; falha do banco -> 500 (provedor reenvia)", async () => {
    expect((await handleWebhook(mk(`org=${org}&t=${tok}`, {}), "resend", parse, (async () => new Response("", { status: 400 })) as any)).status).toBe(401);
    expect((await handleWebhook(mk(`org=${org}&t=${tok}`, {}), "resend", parse, (async () => new Response("", { status: 503 })) as any)).status).toBe(500);
  });
});

import { parseResend as pr } from "./webhooks";
describe("e-mail recebido", () => {
  it("normaliza email.received como retorno do credor", () => {
    const e = pr({ type: "email.received", data: { email_id: "abc", from: "Maria <MARIA@x.com>", subject: "Sobre meu precatório" } }, "msg_1");
    expect(e).toMatchObject({ kind: "email.inbound", event_id: "resend:msg_1", from: "maria <maria@x.com>", subject: "Sobre meu precatório" });
  });
  it("ignora evento sem remetente", () => { expect(pr({ type: "email.received", data: { email_id: "abc" } })).toBeNull(); });
});
