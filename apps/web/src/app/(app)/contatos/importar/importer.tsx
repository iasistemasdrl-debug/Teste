"use client";
import { useState } from "react";
import { FIELD_LABEL, guessField, normalizeCpf, normalizeEmail, normalizePhoneBR, parseDelimited, type Field } from "@/lib/normalize";

type Stats = Record<string, number>;
const LABEL: Record<string, string> = { total: "Registros lidos", novos: "Pessoas novas", ja_cadastrados: "Já cadastradas", restritos: "Com restrição de contato (ignoradas)", duplicados_no_arquivo: "Duplicadas no arquivo", sem_nome: "Sem nome (ignoradas)", cpf_invalido: "CPF inválido", telefones_validos: "Telefones válidos (estrutura)", telefones_invalidos: "Telefones inválidos", emails: "E-mails válidos" };
const BATCH = 400;

async function call(body: unknown) {
  const r = await fetch("/api/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? "erro");
  return j;
}

export default function Importer() {
  const [rows, setRows] = useState<string[][]>([]);
  const [map, setMap] = useState<Field[]>([]);
  const [fname, setFname] = useState("");
  const [origin, setOrigin] = useState(""); const [basis, setBasis] = useState(""); const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(""); const [err, setErr] = useState("");
  const [report, setReport] = useState<Stats | null>(null); const [done, setDone] = useState(false);

  async function onFile(f: File) {
    setErr(""); setReport(null); setDone(false);
    const all = parseDelimited(await f.text());
    if (all.length < 2) return setErr("Arquivo vazio ou sem linhas de dados.");
    setFname(f.name); setRows(all); setMap(all[0].map(guessField));
  }

  // Monta as linhas mapeadas e remove duplicadas dentro do arquivo (antes de enviar)
  function build() {
    const out: any[] = []; let dup = 0; const seen = new Set<string>();
    for (const r of rows.slice(1)) {
      const o: any = { phones: [], emails: [] };
      map.forEach((f, i) => { const v = (r[i] ?? "").trim(); if (!v || f === "ignore") return; if (f === "phone") o.phones.push(v); else if (f === "email") o.emails.push(v); else o[f] = v; });
      const keys = [...(o.cpf && normalizeCpf(o.cpf) ? ["c:" + normalizeCpf(o.cpf)] : []),
        ...o.phones.map((p: string) => { const n = normalizePhoneBR(p); return "e164" in n ? "p:" + n.e164 : ""; }).filter(Boolean),
        ...o.emails.map((e: string) => { const n = normalizeEmail(e); return n ? "e:" + n : ""; }).filter(Boolean)];
      if (keys.some((k) => seen.has(k))) { dup++; continue; }
      keys.forEach((k) => seen.add(k)); out.push(o);
    }
    return { out, dup };
  }

  async function run(action: "preview" | "commit") {
    setErr(""); setBusy(action === "preview" ? "Analisando…" : "Importando…");
    try {
      const { out, dup } = build();
      let importId = "";
      if (action === "commit") importId = (await call({ action: "start", filename: fname, origin, basis })).importId;
      const total: Stats = { duplicados_no_arquivo: dup };
      for (let i = 0; i < out.length; i += BATCH) {
        const { stats } = await call({ action, importId, rows: out.slice(i, i + BATCH) });
        for (const [k, v] of Object.entries(stats)) total[k] = (total[k] ?? 0) + (v as number);
        total.total = (total.total ?? 0); setBusy(`${action === "preview" ? "Analisando" : "Importando"}… ${Math.min(i + BATCH, out.length)}/${out.length}`);
      }
      total.total = (total.total ?? 0) + dup;
      if (action === "commit") { await call({ action: "finish", importId, stats: total }); setDone(true); }
      setReport(total);
    } catch (e: any) { setErr(e.message); } finally { setBusy(""); }
  }

  const hasName = map.includes("name");
  const canRun = hasName && origin.trim().length >= 10 && basis.trim().length >= 10 && ok;
  return (
    <div className="space-y-6">
      <input type="file" accept=".csv,.txt,.tsv" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} className="text-sm" />
      {err && <p role="alert" className="text-crit text-sm">{err}</p>}
      {rows.length > 0 && (<>
        <section className="bg-surface border border-line rounded-xl p-5 overflow-x-auto">
          <h2 className="text-xs text-gold uppercase tracking-wider mb-3">Mapeamento de colunas · {rows.length - 1} linhas</h2>
          <table className="text-sm"><thead><tr>{rows[0].map((h, i) => <th key={i} className="text-left pr-4 pb-2 font-normal text-na">{h}<select value={map[i]} onChange={(e) => setMap(map.map((m, j) => (j === i ? (e.target.value as Field) : m)))} className="block bg-bg border border-line rounded p-1 mt-1 text-gold">{(Object.keys(FIELD_LABEL) as Field[]).map((f) => <option key={f} value={f}>{FIELD_LABEL[f]}</option>)}</select></th>)}</tr></thead>
            <tbody>{rows.slice(1, 4).map((r, i) => <tr key={i} className="border-t border-line">{r.map((c, j) => <td key={j} className="pr-4 py-1 text-na">{map[j] === "cpf" ? c.replace(/\d(?=\d{2})/g, "•") : c}</td>)}</tr>)}</tbody></table>
          {!hasName && <p className="text-warn text-xs mt-2">Mapeie ao menos a coluna “Nome”.</p>}
        </section>
        <section className="bg-surface border border-line rounded-xl p-5 space-y-3">
          <h2 className="text-xs text-gold uppercase tracking-wider">Origem e autorização da base</h2>
          <textarea value={origin} onChange={(e) => setOrigin(e.target.value)} placeholder="Origem da base (de onde veio, quem forneceu, data)" className="w-full bg-bg border border-line rounded p-2 text-sm" rows={2} />
          <textarea value={basis} onChange={(e) => setBasis(e.target.value)} placeholder="Base de autorização/legal para contato (LGPD)" className="w-full bg-bg border border-line rounded p-2 text-sm" rows={2} />
          <label className="flex gap-2 text-sm"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />Declaro que tenho autorização para usar esta base e que a validação jurídica foi realizada.</label>
          <div className="flex gap-3">
            <button disabled={!hasName || !!busy} onClick={() => run("preview")} className="border border-gold text-gold rounded-lg px-4 py-2 text-sm disabled:opacity-40">Analisar (sem gravar)</button>
            <button disabled={!canRun || !!busy || !report || done} onClick={() => run("commit")} className="bg-gold text-bg rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-40">Confirmar importação</button>
            {busy && <span className="text-sm text-na self-center">{busy}</span>}
          </div>
        </section></>)}
      {report && <section className="bg-surface border border-line rounded-xl p-5"><h2 className="text-xs text-gold uppercase tracking-wider mb-3">{done ? "Importação concluída" : "Relatório prévio (nada foi gravado)"}</h2>
        <dl className="grid sm:grid-cols-2 gap-x-8 gap-y-1 text-sm">{Object.keys(LABEL).map((k) => <div key={k} className="flex justify-between border-b border-line py-1"><dt className="text-na">{LABEL[k]}</dt><dd>{report[k] ?? 0}</dd></div>)}</dl>
        <p className="text-xs text-na mt-3">Validação apenas estrutural: não confirma que o telefone existe, é WhatsApp ou que o e-mail entrega.</p></section>}
    </div>
  );
}
