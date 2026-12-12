// Normalização e validação estrutural. Não confirma existência real de telefone/e-mail.
export type PhoneResult = { e164: string; kind: "mobile" | "landline" } | { invalid: string };

export function normalizePhoneBR(raw: string): PhoneResult {
  let d = (raw ?? "").replace(/\D/g, "");
  if (!d) return { invalid: "vazio" };
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
  d = d.replace(/^0+/, "");
  if (d.length !== 10 && d.length !== 11) return { invalid: "tamanho" };
  if (/^(\d)\1+$/.test(d)) return { invalid: "dígitos repetidos" };
  const ddd = Number(d.slice(0, 2));
  if (ddd < 11 || ddd > 99 || d[1] === "0") return { invalid: "DDD" };
  if (d.length === 11) return d[2] === "9" ? { e164: "+55" + d, kind: "mobile" } : { invalid: "celular sem 9" };
  return /[2-5]/.test(d[2]) ? { e164: "+55" + d, kind: "landline" } : { invalid: "formato" };
}

export function normalizeCpf(raw: string): string | null {
  const d = (raw ?? "").replace(/\D/g, "");
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return null;
  const dv = (n: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]) ? d : null;
}

export function normalizeEmail(raw: string): string | null {
  const e = (raw ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 254 ? e : null;
}

const strip = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
export type Field = "name" | "cpf" | "phone" | "email" | "processo" | "precatorio" | "ente" | "titular" | "ignore";
export const FIELD_LABEL: Record<Field, string> = { name: "Nome", cpf: "CPF", phone: "Telefone/WhatsApp", email: "E-mail", processo: "Nº do processo", precatorio: "Nº do precatório", ente: "Ente devedor", titular: "Titularidade", ignore: "Ignorar" };

export function guessField(header: string): Field {
  const h = strip(header);
  if (/^(nome|name|credor|requerente|beneficiario)/.test(h)) return "name";
  if (/cpf|documento/.test(h)) return "cpf";
  if (/tel|cel|fone|whats|contato/.test(h)) return "phone";
  if (/mail/.test(h)) return "email";
  if (/processo/.test(h)) return "processo";
  if (/precat/.test(h)) return "precatorio";
  if (/ente|devedor/.test(h)) return "ente";
  if (/titular/.test(h)) return "titular";
  return "ignore";
}

// CSV/TXT: detecta delimitador e respeita aspas
export function parseDelimited(text: string): string[][] {
  const t = text.replace(/^﻿/, "");
  const first = t.split(/\r?\n/, 1)[0] ?? "";
  const delim = [";", "\t", ","].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}
