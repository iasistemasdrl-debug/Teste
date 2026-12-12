import { describe, it, expect } from "vitest";
import { buildPlan } from "./import-plan";
import { idHash } from "./hash";

// Cliente falso mínimo: from(t).select().eq().in(col, vals) -> linhas filtradas
const fake = (tables: Record<string, any[]>) => ({
  from: (t: string) => ({ select: () => ({ eq: () => ({ in: async (col: string, vals: string[]) => ({ data: (tables[t] ?? []).filter((r) => vals.includes(r[col])) }) }) }) }),
}) as any;

describe("buildPlan", () => {
  const cpf = "52998224725";
  it("não importa pessoa com restrição (por telefone) e conta restritos", async () => {
    const sb = fake({ contact_suppressions: [{ identifier_hash: idHash("phone", "+5511987654321") }] });
    const p = await buildPlan(sb, "o", [{ name: "A", phones: ["(11) 98765-4321"] }, { name: "B", phones: ["11 97777-6666"] }], new Set());
    expect(p.stats.restritos).toBe(1); expect(p.stats.novos).toBe(1); expect(p.newContacts[0].row.name).toBe("B");
  });
  it("restrição por CPF vale mesmo com telefone novo", async () => {
    const sb = fake({ contact_suppressions: [{ identifier_hash: idHash("cpf", cpf) }] });
    const p = await buildPlan(sb, "o", [{ name: "A", cpf: "529.982.247-25", phones: ["11 97777-6666"] }], new Set());
    expect(p.stats.restritos).toBe(1); expect(p.newContacts).toHaveLength(0);
  });
  it("já cadastrado não duplica; novo telefone vai para a pessoa existente", async () => {
    const sb = fake({ contacts: [{ id: "c1", document_hash: idHash("cpf", cpf) }] });
    const p = await buildPlan(sb, "o", [{ name: "A", cpf, phones: ["11 97777-6666"] }], new Set());
    expect(p.stats.ja_cadastrados).toBe(1); expect(p.newContacts).toHaveLength(0);
    expect(p.addToExisting[0]).toEqual({ contactId: "c1", phones: ["+5511977776666"], emails: [] });
  });
  it("telefone inválido não invalida a pessoa; sem nome é descartado; duplicado no lote", async () => {
    const p = await buildPlan(fake({}), "o", [
      { name: "A", phones: ["123", "11 97777-6666"] }, { name: "", phones: ["11 96666-5555"] }, { name: "A2", phones: ["11 97777-6666"] },
    ], new Set());
    expect(p.stats).toMatchObject({ novos: 1, telefones_invalidos: 1, sem_nome: 1, duplicados_no_arquivo: 1 });
  });
});
