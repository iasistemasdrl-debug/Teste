import { NextResponse, type NextRequest } from "next/server";
import { getContext } from "@/lib/supabase/server";
import { extractText, splitText, ExtractError, MAX_BYTES } from "@/lib/doc-extract";

export const runtime = "nodejs";
export const maxDuration = 60;
const CATS = ["roteiro", "faq", "politica", "objecao", "juridico_aprovado", "outro"];
const out = (o: object, s = 200) => NextResponse.json(o, { status: s, headers: { "cache-control": "no-store" } });

// O arquivo original NÃO é guardado: só o texto extraído, como RASCUNHO (não vale para consulta nem para a Lara até alguém revisar e publicar).
export async function POST(req: NextRequest) {
  const c = await getContext();
  if (!c?.orgId) return out({ error: "Não autenticado." }, 401);
  if (!["master_admin", "admin", "supervisor", "lawyer"].includes(c.role ?? "")) return out({ error: "Seu perfil não importa documentos." }, 403);
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BYTES + 200_000) return out({ error: "Arquivo acima de 4 MB." }, 413);
  let fd: FormData; try { fd = await req.formData(); } catch { return out({ error: "Envio inválido." }, 400); }
  const file = fd.get("file");
  if (!(file instanceof File)) return out({ error: "Selecione um arquivo." }, 400);
  const category = CATS.includes(String(fd.get("category"))) ? String(fd.get("category")) : "outro";
  const useInLara = fd.get("use_in_lara") === "on";
  const title = (String(fd.get("title") ?? "").trim() || file.name.replace(/\.(pdf|docx)$/i, "")).replace(/\s+/g, " ").slice(0, 150);
  if (title.length < 3) return out({ error: "Informe um título (mínimo 3 caracteres)." }, 400);
  let ex; try { ex = await extractText(new Uint8Array(await file.arrayBuffer())); } catch (e) { return out({ error: e instanceof ExtractError ? e.message : "Falha ao ler o arquivo." }, 422); }
  const parts = splitText(ex.text);
  if (parts.length > 15) return out({ error: `O arquivo gerou ${parts.length} partes (máx. 15). Divida o arquivo.` }, 422);
  const ids: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const { data, error } = await c.sb.rpc("kb_save_document", { org: c.orgId, p_id: null, p_title: parts.length > 1 ? `${title} (parte ${i + 1} de ${parts.length})` : title, p_category: category, p_content: parts[i], p_use_in_lara: useInLara });
    if (error) return out({ error: `Falha ao salvar a parte ${i + 1}: ${error.message.slice(0, 150)}`, saved: ids.length }, 400);
    ids.push(String(data));
  }
  await c.sb.rpc("log_audit", { org: c.orgId, p_action: "kb.import", p_entity_type: "kb_document", p_entity_id: ids[0], p_details: { kind: ex.kind, parts: parts.length, chars: ex.text.length } });
  return out({ ok: true, drafts: ids.length, chars: ex.text.length, pages: ex.pages ?? null, kind: ex.kind });
}
