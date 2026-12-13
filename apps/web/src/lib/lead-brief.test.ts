import { describe, expect, it } from "vitest";
import { dossierText, parseBrief } from "./lead-brief";

describe("resumo da Lara para a atendente", () => {
  it("lê o JSON e mantém uma sugestão segura", () => {
    const b = parseBrief('{"summary":"Credor interessado; pediu retorno.","suggestion":"Olá! Aqui é da equipe Reis Lobo. Posso te ligar amanhã de manhã?"}');
    expect(b?.summary).toContain("interessado"); expect(b?.suggestion).toContain("amanhã"); expect(b?.flags).toEqual([]);
  });
  it("remove a sugestão que promete dinheiro", () => {
    const b = parseBrief('{"summary":"Credor perguntou valor.","suggestion":"Você vai receber R$ 50.000 garantido em 30 dias."}');
    expect(b?.suggestion).toBe(""); expect(b?.flags.some((f) => f.startsWith("sugestao_removida"))).toBe(true);
  });
  it("rejeita saída que não é JSON ou sem resumo", () => { expect(parseBrief("nada")).toBeNull(); expect(parseBrief('{"summary":""}')).toBeNull(); });
  it("o texto enviado à IA reúne ligações e todos os canais, sem telefone/e-mail", () => {
    const t = dossierText({ contact: { name: "Maria", stage: "novo", status: "active", info: { processo: "123" } },
      calls: [{ at: "2026-12-12T15:00:00Z", status: "completed", outcome: "interested", duration_s: 95 }],
      conversations: [{ channel: "whatsapp", mode: "human", messages: [{ dir: "in", author: "contato", body: "quero saber mais", at: "2026-12-12T16:00:00Z" }] }, { channel: "email", mode: "human", messages: [{ dir: "in", author: "contato", body: "Assunto: dúvida", at: "2026-12-12T17:00:00Z" }] }] });
    expect(t).toContain("interessado"); expect(t).toContain("WhatsApp"); expect(t).toContain("E-mail"); expect(t).toContain("CREDOR: quero saber mais");
    expect(t).not.toMatch(/\+55|@/);
  });
});
