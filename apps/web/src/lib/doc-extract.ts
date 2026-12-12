import JSZip from "jszip";

export const MAX_BYTES = 4 * 1024 * 1024;          // limite do corpo de funções na Vercel é ~4,5 MB
export const MAX_PART = 18000;                       // a base aceita até 20.000 caracteres por documento
export type Extracted = { text: string; kind: "pdf" | "docx"; pages?: number };

const clean = (s: string) => s.replace(/\u0000/g, "").replace(/\r\n?/g, "\n").replace(/[ \t\f\v ]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

export class ExtractError extends Error {}

export function detectKind(buf: Uint8Array): "pdf" | "docx" | null {
  if (buf.length > 4 && String.fromCharCode(...buf.slice(0, 5)) === "%PDF-") return "pdf";
  if (buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 3 && buf[3] === 4) return "docx";   // zip: confirmado ao abrir
  return null;
}

export async function extractText(buf: Uint8Array): Promise<Extracted> {
  if (buf.length > MAX_BYTES) throw new ExtractError("Arquivo acima de 4 MB.");
  const kind = detectKind(buf);
  if (!kind) throw new ExtractError("Formato não suportado. Envie PDF ou DOCX (Word).");
  if (kind === "pdf") {
    const { extractText: pdfText, getDocumentProxy } = await import("unpdf");
    let pdf; try { pdf = await getDocumentProxy(buf); } catch { throw new ExtractError("Não consegui abrir o PDF (corrompido ou protegido por senha)."); }
    if (pdf.numPages > 300) throw new ExtractError("PDF com mais de 300 páginas: divida o arquivo.");
    const { text, totalPages } = await pdfText(pdf, { mergePages: false });
    const t = clean((text as string[]).join("\n\n"));
    if (t.length < 20) throw new ExtractError("O PDF não tem texto selecionável (provavelmente escaneado). Não há leitura de imagem (OCR): digite ou cole o texto.");
    return { text: t, kind, pages: totalPages };
  }
  // DOCX é um zip: confere que é mesmo um .docx e limita o tamanho descompactado (proteção contra zip bomb)
  let zip; try { zip = await JSZip.loadAsync(buf); } catch { throw new ExtractError("Arquivo DOCX inválido."); }
  if (!zip.file("word/document.xml")) throw new ExtractError("Arquivo DOCX inválido (sem word/document.xml).");
  let total = 0; zip.forEach((_, f) => { total += (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0; });
  if (total > 40 * 1024 * 1024) throw new ExtractError("DOCX descompactado grande demais.");
  const mammoth = await import("mammoth");
  const r = await mammoth.extractRawText({ buffer: Buffer.from(buf) });
  const t = clean(r.value);
  if (t.length < 20) throw new ExtractError("O documento não tem texto suficiente.");
  return { text: t, kind };
}

// Divide em partes <= MAX_PART respeitando parágrafos; parágrafo gigante é cortado.
export function splitText(text: string, max = MAX_PART): string[] {
  if (text.length <= max) return [text];
  const parts: string[] = []; let cur = "";
  const push = () => { if (cur.trim().length >= 20) parts.push(cur.trim()); cur = ""; };
  for (const para of text.split(/\n{2,}/)) {
    let p = para;
    while (p.length > max) { if (cur) push(); parts.push(p.slice(0, max)); p = p.slice(max); }
    if (cur.length + p.length + 2 > max) push();
    cur += (cur ? "\n\n" : "") + p;
  }
  push();
  return parts;
}
