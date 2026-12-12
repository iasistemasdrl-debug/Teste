import { describe, it, expect } from "vitest";
import { normalizePhoneBR, normalizeCpf, normalizeEmail, parseDelimited, guessField } from "./normalize";

describe("normalize", () => {
  it("telefones BR", () => {
    expect(normalizePhoneBR("(11) 98765-4321")).toEqual({ e164: "+5511987654321", kind: "mobile" });
    expect(normalizePhoneBR("+55 11 3456-7890")).toEqual({ e164: "+551134567890", kind: "landline" });
    expect(normalizePhoneBR("1198765432")).toHaveProperty("invalid");
    expect(normalizePhoneBR("11111111111")).toHaveProperty("invalid");
    expect(normalizePhoneBR("")).toHaveProperty("invalid");
    expect(normalizePhoneBR("0987")).toHaveProperty("invalid");
  });
  it("cpf", () => {
    expect(normalizeCpf("529.982.247-25")).toBe("52998224725");
    expect(normalizeCpf("529.982.247-24")).toBeNull();
    expect(normalizeCpf("111.111.111-11")).toBeNull();
  });
  it("email", () => {
    expect(normalizeEmail(" Foo@Bar.com ")).toBe("foo@bar.com");
    expect(normalizeEmail("foo@bar")).toBeNull();
  });
  it("csv com aspas e ;", () => {
    expect(parseDelimited('Nome;Telefone\n"Silva; João";11987654321\n')).toEqual([["Nome", "Telefone"], ["Silva; João", "11987654321"]]);
  });
  it("cabeçalhos", () => {
    expect(guessField("Nº do Precatório")).toBe("precatorio");
    expect(guessField("E-mail")).toBe("email");
    expect(guessField("Celular")).toBe("phone");
  });
});
