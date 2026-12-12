import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";

export type Section = { name: string; columns: string[]; rows: unknown[][] };
export type Report = { kind: string; title: string; from: string; to: string; generated_at: string; sections: Section[] };

const TZ = "America/Sao_Paulo";
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
export function fmtCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "Sim" : "Não";
  if (typeof v === "string" && ISO.test(v)) { const d = new Date(v); if (!isNaN(+d)) return d.toLocaleString("pt-BR", { timeZone: TZ, dateStyle: "short", timeStyle: "short" }); }
  return String(v);
}
export const fmtDate = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const FOOT = "Números agregados: este relatório não contém nomes, telefones, e-mails ou documentos de credores.";

export async function toXlsx(r: Report): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); wb.creator = "Projeto Lara"; wb.created = new Date(r.generated_at);
  const cover = wb.addWorksheet("Resumo");
  cover.addRow([r.title]).font = { bold: true, size: 16 };
  cover.addRow([`Período: ${fmtDate(r.from)} a ${fmtDate(r.to)}`]);
  cover.addRow([`Gerado em: ${fmtCell(r.generated_at)} (horário de Brasília)`]);
  cover.addRow([FOOT]); cover.addRow([]);
  r.sections.forEach((s, i) => cover.addRow([`${i + 1}. ${s.name}`, `${s.rows.length} linha(s)`]));
  cover.getColumn(1).width = 90; cover.getColumn(2).width = 16;
  const used = new Set<string>(["Resumo"]);
  r.sections.forEach((s, i) => {
    let name = `${i + 1}-${s.name.replace(/[\\/*?:[\]]/g, " ")}`.slice(0, 31); while (used.has(name)) name = name.slice(0, 28) + "…" + i; used.add(name);
    const ws = wb.addWorksheet(name);
    const h = ws.addRow(s.columns); h.font = { bold: true, color: { argb: "FF111011" } };
    h.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD4BF88" } }; });
    ws.views = [{ state: "frozen", ySplit: 1 }];
    for (const row of s.rows) ws.addRow(row.map((v) => (typeof v === "number" ? v : fmtCell(v))));
    s.columns.forEach((c, ci) => { const max = Math.max(c.length, ...s.rows.map((rw) => fmtCell(rw[ci]).length)); ws.getColumn(ci + 1).width = Math.min(60, Math.max(10, max + 2)); });
    if (!s.rows.length) ws.addRow(["Sem dados no período."]);
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// Helvetica padrão só codifica WinAnsi: troca o que não couber (acentos do português cabem).
const safe = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/[^\x20-\x7E -ÿ]/g, "?").replace(/[\r\n\t]+/g, " ");

export async function toPdf(r: Report): Promise<Uint8Array> {
  const doc = await PDFDocument.create(); doc.setTitle(r.title); doc.setCreator("Projeto Lara");
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 841.89, H = 595.28, M = 36, gold = rgb(0.54, 0.4, 0.09), ink = rgb(0.07, 0.06, 0.07), grey = rgb(0.4, 0.4, 0.4);
  let page = doc.addPage([W, H]); let y = H - M;
  const newPage = () => { page = doc.addPage([W, H]); y = H - M; };
  const fit = (t: string, f: PDFFont, size: number, w: number) => { let s = safe(t); if (f.widthOfTextAtSize(s, size) <= w) return s; while (s.length > 1 && f.widthOfTextAtSize(s + "...", size) > w) s = s.slice(0, -1); return s + "..."; };
  const text = (t: string, x: number, size: number, f: PDFFont = font, color = ink) => page.drawText(safe(t), { x, y, size, font: f, color });

  text(r.title, M, 18, bold, gold); y -= 20;
  text(`Período: ${fmtDate(r.from)} a ${fmtDate(r.to)}   |   Gerado em ${fmtCell(r.generated_at)} (Brasília)`, M, 9, font, grey); y -= 14;
  text(FOOT, M, 8, font, grey); y -= 22;

  const usable = W - 2 * M;
  for (const s of r.sections) {
    if (y < M + 70) newPage();
    text(s.name, M, 11, bold); y -= 15;
    if (!s.rows.length) { text("Sem dados no período.", M, 9, font, grey); y -= 22; continue; }
    const cells = s.rows.map((rw) => rw.map(fmtCell));
    const want = s.columns.map((c, i) => Math.min(60, Math.max(c.length, ...cells.map((rw) => rw[i].length), 4)));
    const tot = want.reduce((a, b) => a + b, 0); const widths = want.map((w) => (w / tot) * usable);
    const header = () => {
      page.drawRectangle({ x: M, y: y - 4, width: usable, height: 15, color: rgb(0.83, 0.75, 0.53) });
      let x = M; s.columns.forEach((c, i) => { text(fit(c, bold, 8, widths[i] - 6), x + 3, 8, bold); x += widths[i]; }); y -= 16;
    };
    header();
    cells.forEach((rw, ri) => {
      if (y < M + 20) { newPage(); header(); }
      if (ri % 2) page.drawRectangle({ x: M, y: y - 4, width: usable, height: 13, color: rgb(0.96, 0.95, 0.92) });
      let x = M; rw.forEach((c, i) => { text(fit(c, font, 8, widths[i] - 6), x + 3, 8); x += widths[i]; }); y -= 13;
    });
    y -= 14;
  }
  const pages = doc.getPages();
  pages.forEach((p, i) => p.drawText(`Projeto Lara | Reis Lobo - DRL   página ${i + 1} de ${pages.length}`, { x: M, y: 18, size: 7.5, font, color: grey }));
  return doc.save();
}
