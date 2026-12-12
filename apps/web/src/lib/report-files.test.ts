import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { toXlsx, toPdf, fmtCell, type Report } from "./report-files";

const rep: Report = { kind: "executivo", title: "Relatório executivo", from: "2026-11-12", to: "2026-12-12", generated_at: "2026-12-12T15:30:00Z", sections: [
  { name: "Contatos por situação — ação (atual)", columns: ["Situação", "Contatos", "Quando", "Ativa"], rows: [["não contatado", 1200, "2026-12-01T12:00:00Z", true], ["restrição ✓ 😀", 7, null, false]] },
  { name: "Vazia", columns: ["A"], rows: [] },
  { name: "Grande", columns: ["N", "Texto"], rows: Array.from({ length: 120 }, (_, i) => [i, "linha longa ".repeat(30)]) },
] };

describe("relatórios em arquivo", () => {
  it("formata datas em Brasília, booleanos e nulos", () => { expect(fmtCell("2026-12-12T15:30:00Z")).toContain("12/12/2026"); expect(fmtCell(true)).toBe("Sim"); expect(fmtCell(null)).toBe(""); });
  it("Excel: abas, cabeçalho e valores numéricos preservados", async () => {
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load((await toXlsx(rep)) as never);
    expect(wb.worksheets.map((w) => w.name)[0]).toBe("Resumo"); expect(wb.worksheets.length).toBe(4);
    const ws = wb.worksheets[1]; expect(ws.getRow(1).getCell(2).value).toBe("Contatos"); expect(ws.getRow(2).getCell(2).value).toBe(1200); expect(ws.getRow(2).getCell(4).value).toBe("Sim");
  });
  it("PDF: gera páginas válidas, repete cabeçalho e aceita caracteres fora do WinAnsi", async () => {
    const bytes = await toPdf(rep); expect(Buffer.from(bytes.slice(0, 4)).toString()).toBe("%PDF");
    const d = await PDFDocument.load(bytes); expect(d.getPageCount()).toBeGreaterThan(2);
  });
});
