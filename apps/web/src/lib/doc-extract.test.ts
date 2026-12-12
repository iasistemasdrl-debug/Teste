import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { extractText, splitText, detectKind, ExtractError } from "./doc-extract";

async function docx(paragraphs: string[]) {
  const z = new JSZip();
  z.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  z.file("_rels/.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  z.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`);
  return new Uint8Array(await z.generateAsync({ type: "uint8array" }));
}
async function pdf(lines: string[]) {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica); const p = d.addPage();
  lines.forEach((l, i) => p.drawText(l, { x: 40, y: 780 - i * 16, size: 11, font: f })); return await d.save();
}

describe("importação de PDF/DOCX", () => {
  it("lê texto de DOCX com acentos", async () => {
    const r = await extractText(await docx(["A Reis Lobo atua com precatórios.", "Segundo parágrafo da política interna."]));
    expect(r.kind).toBe("docx"); expect(r.text).toContain("precatórios"); expect(r.text).toContain("Segundo parágrafo");
  });
  it("lê texto de PDF", async () => {
    const r = await extractText(await pdf(["Politica de atendimento da equipe.", "Nunca prometer valores ao credor."]));
    expect(r.kind).toBe("pdf"); expect(r.text).toContain("Nunca prometer valores"); expect(r.pages).toBe(1);
  });
  it("PDF sem texto (escaneado) dá erro claro", async () => {
    const d = await PDFDocument.create(); d.addPage(); await expect(extractText(await d.save())).rejects.toThrow(/OCR/);
  });
  it("rejeita formato desconhecido, zip que não é docx e arquivo grande", async () => {
    await expect(extractText(new TextEncoder().encode("texto puro qualquer"))).rejects.toBeInstanceOf(ExtractError);
    const z = new JSZip(); z.file("a.txt", "x"); await expect(extractText(new Uint8Array(await z.generateAsync({ type: "uint8array" })))).rejects.toThrow(/inválido/);
    await expect(extractText(new Uint8Array(5 * 1024 * 1024))).rejects.toThrow(/4 MB/);
    expect(detectKind(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe("pdf");
  });
  it("divide texto longo em partes por parágrafo", () => {
    const text = Array.from({ length: 40 }, (_, i) => `Parágrafo ${i} ` + "x".repeat(900)).join("\n\n");
    const parts = splitText(text, 18000); expect(parts.length).toBeGreaterThan(1); expect(parts.every((p) => p.length <= 18000)).toBe(true);
    expect(parts.join("\n\n").replace(/\s/g, "").length).toBe(text.replace(/\s/g, "").length);
    expect(splitText("curto o bastante para uma parte")).toHaveLength(1);
  });
});
