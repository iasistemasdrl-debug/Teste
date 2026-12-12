// Copia o núcleo da Lara (apps/worker/src/lara) para o app web (a Vercel só enxerga apps/web). Rode após editar o núcleo.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
mkdirSync("apps/web/src/lib/lara-gen", { recursive: true });
for (const n of ["guard", "prompt", "provider", "turn", "eval", "scenarios", "sim"])
  writeFileSync(`apps/web/src/lib/lara-gen/${n}.ts`, `// GERADO por scripts/sync-lara.mjs a partir de apps/worker/src/lara/${n}.ts — não edite aqui.\n` + readFileSync(`apps/worker/src/lara/${n}.ts`, "utf8"));
