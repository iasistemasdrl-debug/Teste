import { describe, it, expect } from "vitest";
import { checkNew } from "./password";
describe("política de senha", () => {
  it("rejeita curta, sem número, sem letra, diferente da confirmação e igual à atual", () => {
    expect(checkNew("abc123", "abc123")).toMatch(/12/); expect(checkNew("somenteletrasaqui", "somenteletrasaqui")).toMatch(/números/);
    expect(checkNew("123456789012", "123456789012")).toMatch(/letras/); expect(checkNew("senhaForte1234", "outraForte1234")).toMatch(/confirmação/);
    expect(checkNew("senhaForte1234", "senhaForte1234", "senhaForte1234")).toMatch(/diferente/);
  });
  it("aceita senha válida", () => { expect(checkNew("senhaForte1234", "senhaForte1234", "antiga")).toBeNull(); });
});
